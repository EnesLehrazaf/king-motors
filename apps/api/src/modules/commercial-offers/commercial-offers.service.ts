import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException
} from "@nestjs/common";
import { Prisma, CommercialPolicyStatus } from "@prisma/client";
import { createHash } from "node:crypto";
import { directValuationSchema } from "@kingsauto/shared";
import { MarketDataService } from "../market-data/market-data.service";
import { PrismaService } from "../prisma/prisma.service";
import { PricingService } from "../pricing/pricing.service";
import {
  calculateCommercialScenarios,
  type CommercialMarketEvidence,
  type CommercialModelEvidence,
  type CommercialPolicyEvidence
} from "./commercial-offer.engine";
import {
  calibrationEvidenceSchema,
  commercialPolicyParametersSchema,
  createCommercialPolicySchema,
  type CreateCommercialPolicyInput
} from "./commercial-offer.schemas";

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const object = value as Record<string, unknown>;
    return `{${Object.keys(object).sort().map((key) => `${JSON.stringify(key)}:${stableJson(object[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function sha256(value: unknown) {
  return createHash("sha256").update(stableJson(value)).digest("hex");
}

function toJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

@Injectable()
export class CommercialOffersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly marketData: MarketDataService,
    private readonly pricing: PricingService
  ) {}

  async listPolicies() {
    return this.prisma.commercialPolicy.findMany({
      orderBy: [{ policyKey: "asc" }, { version: "desc" }],
      include: { creator: { select: { id: true, firstName: true, lastName: true } }, approver: { select: { id: true, firstName: true, lastName: true } } }
    });
  }

  async getPolicyDetails(policyKey: string, version: number) {
    const policy = await this.getPolicy(policyKey, version);
    const events = await this.prisma.commercialPolicyEvent.findMany({
      where: { policyId: policy.id }, orderBy: { createdAt: "asc" },
      include: { actor: { select: { id: true, firstName: true, lastName: true } } }
    });
    return { ...policy, events };
  }

  async createDraft(input: CreateCommercialPolicyInput, actorId: string, ipAddress?: string) {
    const parameters = commercialPolicyParametersSchema.parse(input.parameters);
    const combination = await this.prisma.vehicleCatalogCombination.findUnique({
      where: { id: input.segmentKey }, select: { id: true }
    });
    if (!combination) throw new BadRequestException("Politika segmenti kanonik araç kombinasyonu olmalı.");
    const latest = await this.prisma.commercialPolicy.findFirst({
      where: { policyKey: input.policyKey }, orderBy: { version: "desc" }, select: { version: true }
    });
    const version = (latest?.version ?? 0) + 1;
    try {
      const policy = await this.prisma.$transaction(async (tx) => {
      const created = await tx.commercialPolicy.create({
        data: {
          policyKey: input.policyKey,
          version,
          segmentKey: input.segmentKey,
          effectiveFrom: new Date(input.effectiveFrom),
          effectiveTo: input.effectiveTo ? new Date(input.effectiveTo) : null,
          parameters: toJson(parameters),
          createdById: actorId
        }
      });
      const snapshot = { policyKey: created.policyKey, version: created.version, segmentKey: created.segmentKey, status: created.status, calibrationStatus: created.calibrationStatus, effectiveFrom: created.effectiveFrom.toISOString(), effectiveTo: created.effectiveTo?.toISOString() ?? null, parameters };
      await tx.commercialPolicyEvent.create({ data: { policyId: created.id, actorId, action: "draft.created", afterJson: toJson(snapshot) } });
      await tx.auditLog.create({ data: { actorId, action: "commercial-policy.draft-created", entityType: "CommercialPolicy", entityId: created.id, afterJson: toJson(snapshot), ipAddress } });
      return created;
      });
      return policy;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new ConflictException("Bu politika sürümü eşzamanlı olarak oluşturuldu; listeyi yenileyin.");
      }
      throw error;
    }
  }

  async updateDraft(policyKey: string, version: number, input: unknown, expectedRevision: unknown, actorId: string, ipAddress?: string) {
    const policy = await this.getPolicy(policyKey, version);
    if (policy.status !== "draft") throw new ConflictException("Yalnız taslak durumundaki politika düzenlenebilir.");
    if (!Number.isInteger(expectedRevision) || expectedRevision !== policy.draftRevision) throw new ConflictException("Politika taslağı başka bir işlemle değişti; yenileyip tekrar deneyin.");
    if (policy.createdById !== actorId) {
      const owner = await this.prisma.userRole.findFirst({ where: { userId: actorId, role: { name: "OWNER" } }, select: { userId: true } });
      if (!owner) throw new ConflictException("Taslağı yalnızca oluşturan veya OWNER rolündeki kullanıcı düzenleyebilir.");
    }
    const parsed = createCommercialPolicySchema.safeParse({ ...(input as Record<string, unknown>), policyKey, segmentKey: policy.segmentKey });
    if (!parsed.success) throw new BadRequestException({ message: "Ticari politika taslağı geçersiz.", issues: parsed.error.issues });
    const parameters = commercialPolicyParametersSchema.parse(parsed.data.parameters);
    try {
      return await this.prisma.$transaction(async (tx) => {
      const changed = await tx.commercialPolicy.updateMany({ where: { id: policy.id, status: "draft", draftRevision: policy.draftRevision }, data: {
        effectiveFrom: new Date(parsed.data.effectiveFrom), effectiveTo: parsed.data.effectiveTo ? new Date(parsed.data.effectiveTo) : null,
        parameters: toJson(parameters), calibrationStatus: "unverified", calibrationEvidence: Prisma.JsonNull,
        approvedById: null, approvedAt: null, draftRevision: { increment: 1 }
      } });
      if (changed.count !== 1) throw new ConflictException("Politika taslağı eşzamanlı değişti; yenileyip tekrar deneyin.");
      const updated = await tx.commercialPolicy.findUniqueOrThrow({ where: { id: policy.id } });
      const before = { draftRevision: policy.draftRevision, effectiveFrom: policy.effectiveFrom.toISOString(), effectiveTo: policy.effectiveTo?.toISOString() ?? null, parameters: policy.parameters };
      const after = { draftRevision: updated.draftRevision, effectiveFrom: updated.effectiveFrom.toISOString(), effectiveTo: updated.effectiveTo?.toISOString() ?? null, parameters: updated.parameters, calibrationStatus: updated.calibrationStatus };
      await tx.commercialPolicyEvent.create({ data: { policyId: policy.id, actorId, action: "draft.edited", beforeJson: toJson(before), afterJson: toJson(after) } });
      await tx.auditLog.create({ data: { actorId, action: "commercial-policy.draft-edited", entityType: "CommercialPolicy", entityId: policy.id, beforeJson: toJson(before), afterJson: toJson(after), ipAddress } });
      return updated;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2034" || error.code === "P2002")) {
        throw new ConflictException("Politika taslağı eşzamanlı bir işlemle çakıştı; sürümü yenileyip tekrar deneyin.");
      }
      throw error;
    }
  }

  async approvePolicy(policyKey: string, version: number, actorId: string, ipAddress?: string) {
    const policy = await this.getPolicy(policyKey, version);
    if (policy.status !== "draft") throw new ConflictException("Yalnız taslak politika onaylanabilir.");
    const evidence = calibrationEvidenceSchema.safeParse(policy.calibrationEvidence);
    if (policy.calibrationStatus !== "verified" || !evidence.success) {
      throw new ConflictException("Gerçekleşmiş araç alım-satım verisi ve bağımsız kalibrasyon raporu doğrulanmadan politika onaylanamaz.");
    }
    return this.transitionPolicy(policy, "approved", actorId, ipAddress);
  }

  async activatePolicy(policyKey: string, version: number, actorId: string, ipAddress?: string) {
    const policy = await this.getPolicy(policyKey, version);
    if (policy.status !== "approved" || policy.calibrationStatus !== "verified" || !policy.calibrationEvidence) {
      throw new ConflictException("Onaylanmış kalibrasyon kanıtı olmayan politika etkinleştirilemez.");
    }
    if (process.env.COMMERCIAL_OFFER_ENGINE_ENABLED !== "true") {
      throw new ConflictException("Ticari teklif motoru kapalı; müşteri teklifleri için etkinleştirilemez.");
    }
    const now = new Date();
    if (policy.effectiveFrom > now || (policy.effectiveTo && policy.effectiveTo <= now)) {
      throw new ConflictException("Politikanın geçerlilik aralığı dışında etkinleştirme yapılamaz.");
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.commercialPolicy.updateMany({
          where: { segmentKey: policy.segmentKey, status: "active", id: { not: policy.id } },
          data: { status: "archived" }
        });
        const changed = await tx.commercialPolicy.updateMany({
          where: { id: policy.id, status: "approved", calibrationStatus: "verified" },
          data: { status: "active", activatedById: actorId, activatedAt: now }
        });
        if (changed.count !== 1) throw new ConflictException("Politika durumu eşzamanlı değişti; sürümü yenileyin.");
        const updated = await tx.commercialPolicy.findUniqueOrThrow({ where: { id: policy.id } });
        const after = { status: updated.status, activatedAt: now.toISOString(), activatedById: actorId };
        await tx.commercialPolicyEvent.create({ data: { policyId: policy.id, actorId, action: "policy.activated", beforeJson: { status: policy.status }, afterJson: after } });
        await tx.auditLog.create({ data: { actorId, action: "commercial-policy.activated", entityType: "CommercialPolicy", entityId: policy.id, beforeJson: { status: policy.status }, afterJson: after, ipAddress } });
        return updated;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2034" || error.code === "P2002")) {
        throw new ConflictException("Politika etkinleştirme eşzamanlı bir işlemle çakıştı; yeniden deneyin.");
      }
      throw error;
    }
  }

  async archivePolicy(policyKey: string, version: number, actorId: string, ipAddress?: string) {
    const policy = await this.getPolicy(policyKey, version);
    if (policy.status === "archived") return policy;
    return this.transitionPolicy(policy, "archived", actorId, ipAddress);
  }

  async calculatePreview(
    policyKey: string,
    version: number,
    valuationInput: unknown,
    proposedPurchasePrice: string | undefined,
    actorId: string,
    ipAddress?: string
  ) {
    const policy = await this.getPolicy(policyKey, version);
    const valuationResult = directValuationSchema.safeParse(valuationInput);
    if (!valuationResult.success) throw new BadRequestException({ message: "Değerleme girdisi geçersiz.", issues: valuationResult.error.issues });
    const draft = valuationResult.data;
    const parameterResult = commercialPolicyParametersSchema.safeParse(policy.parameters);
    if (!parameterResult.success) throw new ConflictException("Kayıtlı politika parametreleri bütünlük doğrulamasından geçmedi.");
    const [valuation, analysis] = await Promise.all([
      this.pricing.estimate(draft),
      this.marketData.comparables({
        combinationId: draft.vehicle.catalogCombinationId,
        mileage: draft.vehicle.mileage,
        city: draft.vehicle.city,
        tramerAmount: draft.damage.tramerAmount,
        heavyDamageRecord: draft.damage.heavyDamageRecord,
        damageParts: draft.parts,
        equipment: draft.equipment
      })
    ]);
    if (!valuation) throw new BadRequestException("Araç teknik eşleşmesi doğrulanmadı; otomatik ticari analiz oluşturulamaz.");
    if (!analysis) throw new NotFoundException("Araç için kanonik piyasa analiz hedefi bulunamadı.");
    const marketContent = Object.fromEntries(Object.entries(analysis).filter(([key]) => key !== "generatedAt"));
    const marketDatasetVersion = `analysis-sha256-${sha256(marketContent)}`;
    const marketSnapshotId = sha256(analysis);
    const market: CommercialMarketEvidence = {
      combinationId: analysis.target.combinationId,
      datasetVersion: marketDatasetVersion,
      snapshotId: marketSnapshotId,
      analysisStatus: analysis.status,
      asking: {
        status: analysis.askingListings.status as CommercialMarketEvidence["asking"]["status"],
        weightedMedian: analysis.askingListings.weightedMedian,
        weightedPercentiles: analysis.askingListings.weightedPercentiles,
        sampleCount: analysis.askingListings.sampleCount,
        effectiveSampleSize: analysis.askingListings.effectiveSampleSize,
        meanDataAgeDays: analysis.askingListings.meanDataAgeDays
      },
      realizedSales: {
        status: analysis.realizedSales.status as CommercialMarketEvidence["realizedSales"]["status"],
        weightedMedian: analysis.realizedSales.weightedMedian,
        weightedPercentiles: analysis.realizedSales.weightedPercentiles,
        sampleCount: analysis.realizedSales.sampleCount,
        effectiveSampleSize: analysis.realizedSales.effectiveSampleSize,
        meanDataAgeDays: analysis.realizedSales.meanDataAgeDays
      }
    };
    const model: CommercialModelEvidence = {
      sha256: valuation.audit.modelArtifactSha256,
      verified: false,
      rawMlPrediction: String(valuation.audit.rawMl.prediction),
      marketRangeLow: String(valuation.audit.rawMl.rangeLow),
      marketRangeHigh: String(valuation.audit.rawMl.rangeHigh)
    };
    const policyEvidence: CommercialPolicyEvidence = {
      policyKey: policy.policyKey,
      version: policy.version,
      segmentKey: policy.segmentKey,
      status: policy.status,
      calibrationStatus: policy.calibrationStatus,
      parameters: parameterResult.data
    };
    const result = calculateCommercialScenarios({
      policy: policyEvidence,
      market,
      model,
      manualReviewReasons: valuation.manualReviewReasons,
      proposedPurchasePrice
    });
    const trace = {
      ...result,
      policySnapshot: { policyKey: policy.policyKey, version: policy.version, segmentKey: policy.segmentKey, status: policy.status, calibrationStatus: policy.calibrationStatus, parameters: policy.parameters, calibrationEvidence: policy.calibrationEvidence },
      modelEvidence: model,
      marketEvidence: { ...market, analysis },
      valuationLayers: {
        rawMl: valuation.audit.rawMl,
        estimatedMarketRange: { low: valuation.marketLow, high: valuation.marketHigh },
        askingComparableWeightedMedian: market.asking.weightedMedian,
        realizedSaleWeightedMedian: market.realizedSales.weightedMedian,
        expectedSalePriceSource: "verified realized-sales percentiles only"
      },
      manualReviewReasons: valuation.manualReviewReasons,
      commercialOfferEligible: false,
      customerOfferCreated: false
    };
    const sanitizedInput = {
      vehicle: draft.vehicle,
      damage: draft.damage,
      equipment: draft.equipment,
      parts: draft.parts,
      proposedPurchasePrice: proposedPurchasePrice ?? null
    };
    const saved = await this.prisma.$transaction(async (tx) => {
      const row = await tx.commercialCalculation.create({
        data: {
          fingerprint: result.fingerprint,
          policyId: policy.id,
          policyVersion: policy.version,
          marketSnapshotId,
          marketDatasetVersion,
          modelArtifactSha256: model.sha256,
          calculationStatus: result.calculationStatus,
          commercialOfferEligible: false,
          inputJson: toJson(sanitizedInput),
          traceJson: toJson(trace),
          createdById: actorId
        }
      });
      await tx.auditLog.create({
        data: {
          actorId,
          action: "commercial-calculation.preview-blocked",
          entityType: "CommercialCalculation",
          entityId: row.id,
          afterJson: toJson({ fingerprint: row.fingerprint, policyKey: policy.policyKey, policyVersion: policy.version, status: row.calculationStatus, commercialOfferEligible: false }),
          ipAddress
        }
      });
      return row;
    });
    return { calculationId: saved.id, ...trace };
  }

  private async getPolicy(policyKey: string, version: number) {
    const policy = await this.prisma.commercialPolicy.findUnique({ where: { policyKey_version: { policyKey, version } } });
    if (!policy) throw new NotFoundException("Ticari politika sürümü bulunamadı.");
    return policy;
  }

  private async transitionPolicy(
    policy: Awaited<ReturnType<CommercialOffersService["getPolicy"]>>,
    status: CommercialPolicyStatus,
    actorId: string,
    ipAddress?: string
  ) {
    return this.prisma.$transaction(async (tx) => {
      const changed = await tx.commercialPolicy.updateMany({
        where: { id: policy.id, status: policy.status },
        data: { status, approvedById: status === "approved" ? actorId : policy.approvedById, approvedAt: status === "approved" ? new Date() : policy.approvedAt }
      });
      if (changed.count !== 1) throw new ConflictException("Politika durumu eşzamanlı değişti; sürümü yenileyin.");
      const updated = await tx.commercialPolicy.findUniqueOrThrow({ where: { id: policy.id } });
      const after = { status: updated.status, approvedById: updated.approvedById, approvedAt: updated.approvedAt?.toISOString() ?? null };
      await tx.commercialPolicyEvent.create({ data: { policyId: policy.id, actorId, action: `policy.${status}`, beforeJson: { status: policy.status }, afterJson: after } });
      await tx.auditLog.create({ data: { actorId, action: `commercial-policy.${status}`, entityType: "CommercialPolicy", entityId: policy.id, beforeJson: { status: policy.status }, afterJson: after, ipAddress } });
      return updated;
    });
  }
}
