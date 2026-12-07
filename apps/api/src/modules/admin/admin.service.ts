import { ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { Prisma, RoleName } from "@prisma/client";
import type { Request } from "express";
import { PrismaService } from "../prisma/prisma.service";
import { CatalogService } from "../catalog/catalog.service";
import { equipmentValues, roleValues } from "@kingsauto/shared";
import { performance } from "node:perf_hooks";
import { createHash, createHmac, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";

const REQUIRED_MIGRATION = "20261201090000_phase82_idempotency_integrity";

@Injectable()
export class AdminService {
  constructor(private readonly prisma: PrismaService, private readonly catalog: CatalogService) {}

  async overview(days = 30) {
    const since = new Date(Date.now() - (days - 1) * 24 * 60 * 60 * 1000);
    const [applications, valuations, newApplications, reviewPending, reviewCompleted, offers, purchased, rejected,
      verifiedListings, pendingListings, brandModels, daily] = await Promise.all([
      this.prisma.customerApplication.count(),
      this.prisma.valuationResult.count(),
      this.prisma.customerApplication.count({ where: { status: "new" } }),
      this.prisma.valuationResult.count({ where: { manualReviewRequired: true, reviewedAt: null } }),
      this.prisma.valuationResult.count({ where: { reviewedAt: { not: null } } }),
      this.prisma.offer.count(),
      this.prisma.customerApplication.count({ where: { status: "purchased" } }),
      this.prisma.customerApplication.count({ where: { status: "negative" } }),
      this.prisma.marketListing.count({ where: { validationState: "source_verified" } }),
      this.prisma.marketListing.count({ where: { validationState: "pending" } }),
      this.prisma.$queryRaw<Array<{ brand: string; model: string; count: number }>>`
        SELECT v."brand", v."model", COUNT(*)::int AS "count"
        FROM "Vehicle" v GROUP BY v."brand", v."model" ORDER BY COUNT(*) DESC, v."brand", v."model" LIMIT 8
      `,
      this.prisma.$queryRaw<Array<{ day: Date; count: number }>>`
        SELECT date_trunc('day', a."createdAt") AS "day", COUNT(*)::int AS "count"
        FROM "CustomerApplication" a WHERE a."createdAt" >= ${since}
        GROUP BY date_trunc('day', a."createdAt") ORDER BY "day" ASC
      `
    ]);
    const dailyByDate = new Map(daily.map((entry) => [new Date(entry.day).toISOString().slice(0, 10), entry.count]));
    const dailyApplications = Array.from({ length: days }, (_, offset) => {
      const date = new Date(since);
      date.setUTCDate(date.getUTCDate() + offset);
      const key = date.toISOString().slice(0, 10);
      return { date: key, count: dailyByDate.get(key) ?? 0 };
    });
    return {
      generatedAt: new Date().toISOString(),
      counts: {
        applications,
        valuations,
        newApplications,
        reviewPending,
        reviewCompleted,
        offersRecorded: offers,
        offerAcceptanceTracking: "not_available",
        purchased,
        rejectedApplications: rejected,
        conversionRate: applications === 0 ? null : Math.round((purchased / applications) * 10_000) / 100
      },
      dailyApplications,
      brandModels,
      dataQuality: { sourceVerifiedListings: verifiedListings, listingsPendingVerification: pendingListings },
      commercialReadiness: {
        status: "BLOCKED",
        reasons: ["Bağımsız satış verisiyle model doğrulaması ve ticari kalibrasyon tamamlanmadı."],
        percentage: null
      }
    };
  }

  async catalogSummary() {
    const active = await this.catalog.getActiveCatalog();
    const support: Record<string, number> = {};
    const brands = new Map<string, number>();
    for (const variant of active.package.variants) brands.set(variant.brand, (brands.get(variant.brand) ?? 0) + 1);
    for (const combination of active.package.combinations) support[combination.support.status] = (support[combination.support.status] ?? 0) + 1;
    return {
      catalogRevision: active.catalogRevision,
      variants: active.package.variants.length,
      combinations: active.package.combinations.length,
      support,
      brands: [...brands.entries()].sort(([a], [b]) => a.localeCompare(b, "tr")).map(([name, count]) => ({ name, variants: count }))
    };
  }

  async catalogRecords(input: { search?: string; supportStatus?: string; year?: number; page: number }) {
    const active = await this.catalog.getActiveCatalog();
    const byVariant = new Map(active.package.variants.map((variant) => [variant.id, variant]));
    const needle = input.search?.toLocaleLowerCase("tr-TR");
    const filtered = active.package.combinations.flatMap((combination) => {
      const variant = byVariant.get(combination.variantId);
      if (!variant || (input.supportStatus && combination.support.status !== input.supportStatus) || (input.year && combination.modelYear !== input.year)) return [];
      if (needle && ![variant.brand, variant.series, variant.label, variant.engineSize, variant.enginePower].some((value) => value.toLocaleLowerCase("tr-TR").includes(needle))) return [];
      return [{
        id: combination.id, catalogRevision: active.catalogRevision, modelYear: combination.modelYear, supportSnapshotId: active.package.supportSnapshot.id,
        supportStatus: combination.support.status, modelFeatureMappingStatus: combination.support.modelFeatureMappingStatus,
        datasetRows: combination.support.datasetRows, trainingRows: combination.support.trainingRows,
        variant: { brand: variant.brand, series: variant.series, label: variant.label, bodyType: variant.bodyType, fuelType: variant.fuelType, transmission: variant.transmission,
          engineSize: variant.engineSize, enginePower: variant.enginePower, drivetrain: variant.drivetrain, equipmentPackage: variant.equipmentPackage },
        equipmentFitments: active.package.equipmentFitments.filter((fitment) => fitment.combinationId === combination.id).sort((a, b) => a.equipmentKey.localeCompare(b.equipmentKey)).map((fitment) => ({
          equipmentKey: fitment.equipmentKey, kind: fitment.kind, evidenceReference: fitment.evidenceReference, verifiedAt: new Date(fitment.verifiedAt), verifier: fitment.verifier
        }))
      }];
    }).sort((a, b) => a.variant.brand.localeCompare(b.variant.brand, "tr") || a.variant.series.localeCompare(b.variant.series, "tr") || b.modelYear - a.modelYear || a.variant.label.localeCompare(b.variant.label, "tr"));
    const pageSize = 25;
    return { page: input.page, pageSize, total: filtered.length, records: filtered.slice((input.page - 1) * pageSize, input.page * pageSize) };
  }

  async catalogProposals() {
    return this.prisma.catalogChangeProposal.findMany({
      orderBy: [{ updatedAt: "desc" }], take: 200,
      include: { createdBy: { select: { id: true, firstName: true, lastName: true } }, reviewedBy: { select: { id: true, firstName: true, lastName: true } } }
    });
  }

  async createCatalogProposal(input: Record<string, unknown>, actorId: string, request: Request) {
    const kindValue = input.targetKind;
    const targetId = input.targetId;
    const evidenceSource = input.evidenceSource;
    const evidenceReference = input.evidenceReference;
    const sourceUrl = input.sourceUrl;
    const change = input.proposedChange;
    if ((kindValue !== "variant" && kindValue !== "combination" && kindValue !== "equipment") || typeof targetId !== "string" || targetId.length < 5 || targetId.length > 256
      || typeof evidenceSource !== "string" || evidenceSource.trim().length < 3 || evidenceSource.length > 160
      || typeof evidenceReference !== "string" || evidenceReference.trim().length < 3 || evidenceReference.length > 512
      || (sourceUrl !== undefined && sourceUrl !== null && (typeof sourceUrl !== "string" || sourceUrl.length > 2048 || !/^https:\/\//i.test(sourceUrl)))
      || !change || typeof change !== "object" || Array.isArray(change) || JSON.stringify(change).length > 16_384) {
      throw new ConflictException("Katalog taslağı hedef kimlik, değişiklik ve kaynak kanıtı gerektirir.");
    }
    const kind: "variant" | "combination" | "equipment" = kindValue;
    const evidenceSourceValue = evidenceSource as string;
    const evidenceReferenceValue = evidenceReference as string;
    const allowed = kind === "variant"
      ? new Set(["brand", "series", "label", "yearFrom", "yearTo", "bodyType", "fuelType", "transmission", "engineSize", "enginePower", "drivetrain", "equipmentPackage"])
      : kind === "combination" ? new Set(["modelYear"]) : new Set(["kind"]);
    const entries = Object.entries(change as Record<string, unknown>);
    if (!entries.length || entries.some(([key, value]) => !allowed.has(key) || !(typeof value === "string" || typeof value === "number" || value === null)
      || (typeof value === "string" && (!value.trim() || value.length > 160)) || (typeof value === "number" && (!Number.isInteger(value) || value < 1886 || value > 2100)))) {
      throw new ConflictException("Değişiklik alanları hedef türü için izinli veya geçerli değil.");
    }
    if (kind === "equipment" && (!(["standard", "optional", "unavailable"] as const).includes((change as Record<string, unknown>).kind as "standard" | "optional" | "unavailable") || !this.parseEquipmentTarget(targetId))) {
      throw new ConflictException("Donanım taslağı geçerli kombinasyon kimliği, donanım anahtarı ve katalog uyumluluk durumu gerektirir.");
    }
    const currentRevision = (await this.catalog.getActiveCatalog()).catalogRevision;
    const equipmentTarget = kind === "equipment" ? this.parseEquipmentTarget(targetId) : null;
    const target = kind === "variant"
      ? await this.prisma.vehicleCatalogVariant.findUnique({ where: { id: targetId }, select: { id: true } })
      : await this.prisma.vehicleCatalogCombination.findUnique({ where: { id: equipmentTarget?.combinationId ?? targetId }, select: { id: true } });
    if (!currentRevision || !target) throw new NotFoundException("Katalog hedefi bulunamadı.");
    const proposal = await this.prisma.catalogChangeProposal.create({ data: {
      targetKind: kind, targetId, baseRevision: currentRevision, proposedChange: change as Prisma.InputJsonValue,
      evidenceSource: evidenceSourceValue.trim(), evidenceReference: evidenceReferenceValue.trim(), sourceUrl: typeof sourceUrl === "string" ? sourceUrl : null, createdById: actorId
    } });
    await this.prisma.auditLog.create({ data: { actorId, action: "catalog.proposal.created", entityType: "CatalogChangeProposal", entityId: proposal.id,
      afterJson: { targetKind: kind, targetId, baseRevision: currentRevision, fields: entries.map(([key]) => key), evidenceSource: evidenceSourceValue.trim(), evidenceReference: evidenceReferenceValue.trim() } as Prisma.InputJsonValue, ipAddress: request.ip } });
    return proposal;
  }

  async updateCatalogProposal(id: string, input: Record<string, unknown>, actorId: string, request: Request) {
    const proposal = await this.prisma.catalogChangeProposal.findUnique({ where: { id } });
    if (!proposal) throw new NotFoundException("Taslak bulunamadı.");
    if (proposal.createdById !== actorId) throw new ConflictException("Taslağı yalnızca oluşturan kişi düzenleyebilir.");
    if (proposal.status !== "draft") throw new ConflictException("İncelemeye gönderilmiş katalog taslağı değiştirilemez.");
    if (input.expectedRevision !== proposal.revision) throw new ConflictException("Taslak başka bir işlemle değişti; yenileyip tekrar deneyin.");
    const allowed = proposal.targetKind === "variant"
      ? new Set(["brand", "series", "label", "yearFrom", "yearTo", "bodyType", "fuelType", "transmission", "engineSize", "enginePower", "drivetrain", "equipmentPackage"])
      : proposal.targetKind === "equipment" ? new Set(["kind"]) : new Set(["modelYear"]);
    const change = input.proposedChange;
    if (!change || typeof change !== "object" || Array.isArray(change) || !Object.keys(change).length
      || Object.entries(change).some(([key, value]) => !allowed.has(key) || !(typeof value === "string" || typeof value === "number" || value === null)
        || (typeof value === "string" && (!value.trim() || value.length > 160)) || (typeof value === "number" && (!Number.isInteger(value) || value < 1886 || value > 2100)))
      || typeof input.evidenceSource !== "string" || input.evidenceSource.trim().length < 3 || input.evidenceSource.length > 160
      || typeof input.evidenceReference !== "string" || input.evidenceReference.trim().length < 3 || input.evidenceReference.length > 512) {
      throw new ConflictException("Düzenleme alanları veya kanıt bilgisi geçersiz.");
    }
    if (proposal.targetKind === "equipment" && (!(["standard", "optional", "unavailable"] as const).includes((change as Record<string, unknown>).kind as "standard" | "optional" | "unavailable") || !this.parseEquipmentTarget(proposal.targetId))) {
      throw new ConflictException("Donanım taslağı geçerli kombinasyon kimliği ve katalog donanım anahtarı gerektirir.");
    }
    const evidenceSource = input.evidenceSource as string;
    const evidenceReference = input.evidenceReference as string;
    return this.prisma.$transaction(async (tx) => {
      const changed = await tx.catalogChangeProposal.updateMany({ where: { id, status: "draft", revision: proposal.revision, createdById: actorId }, data: {
        proposedChange: change as Prisma.InputJsonValue, evidenceSource: evidenceSource.trim(), evidenceReference: evidenceReference.trim(), revision: { increment: 1 }
      } });
      if (changed.count !== 1) throw new ConflictException("Taslak eşzamanlı değişti; yenileyip tekrar deneyin.");
      const updated = await tx.catalogChangeProposal.findUniqueOrThrow({ where: { id } });
      await tx.auditLog.create({ data: { actorId, action: "catalog.proposal.edited", entityType: "CatalogChangeProposal", entityId: id,
        beforeJson: { revision: proposal.revision }, afterJson: { revision: updated.revision, fields: Object.keys(change) }, ipAddress: request.ip } });
      return updated;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
  }

  private parseEquipmentTarget(targetId: string): { combinationId: string; equipmentKey: (typeof equipmentValues)[number] } | null {
    const separator = targetId.indexOf("|");
    if (separator < 1 || separator !== targetId.lastIndexOf("|")) return null;
    const combinationId = targetId.slice(0, separator);
    const equipmentKey = targetId.slice(separator + 1);
    if (!equipmentValues.includes(equipmentKey as (typeof equipmentValues)[number])) return null;
    return { combinationId, equipmentKey: equipmentKey as (typeof equipmentValues)[number] };
  }

  async transitionCatalogProposal(id: string, decision: "submit" | "approve" | "reject", actorId: string, request: Request) {
    const proposal = await this.prisma.catalogChangeProposal.findUnique({ where: { id } });
    if (!proposal) throw new NotFoundException("Taslak bulunamadı.");
    const currentRevision = (await this.catalog.getActiveCatalog()).catalogRevision;
    if (decision === "submit") {
      if (proposal.createdById !== actorId || proposal.status !== "draft") throw new ConflictException("Yalnız oluşturan kişi taslağı incelemeye gönderebilir.");
      if (proposal.baseRevision !== currentRevision) throw new ConflictException("Katalog sürümü değişmiş; taslağı güncel sürüm üzerinden yeniden oluşturun.");
    } else {
      if (proposal.status !== "pending_review" || proposal.createdById === actorId) throw new ConflictException("İnceleme için bekleyen ve başka kullanıcı tarafından oluşturulmuş taslak gerekir.");
      if (decision === "approve" && proposal.baseRevision !== currentRevision) throw new ConflictException("Aktif katalog taslağın taban sürümünden değişti; eski katalog kanıtı onaylanamaz.");
    }
    const status = decision === "submit" ? "pending_review" : decision === "approve" ? "approved_pending_sync" : "rejected";
    return this.prisma.$transaction(async (tx) => {
      const changed = await tx.catalogChangeProposal.updateMany({ where: { id, status: proposal.status, revision: proposal.revision }, data: {
        status, reviewedById: decision === "submit" ? null : actorId, reviewedAt: decision === "submit" ? null : new Date(), revision: { increment: 1 }
      } });
      if (changed.count !== 1) throw new ConflictException("Taslak eşzamanlı değişti; yenileyip tekrar deneyin.");
      const updated = await tx.catalogChangeProposal.findUniqueOrThrow({ where: { id } });
      await tx.auditLog.create({ data: { actorId, action: `catalog.proposal.${decision}`, entityType: "CatalogChangeProposal", entityId: id,
        beforeJson: { status: proposal.status, revision: proposal.revision }, afterJson: { status, revision: updated.revision, activeCatalogChanged: false }, ipAddress: request.ip } });
      return updated;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
  }

  async modelStatus() {
    const base = (process.env.ML_SERVICE_URL ?? "http://127.0.0.1:8000").replace(/\/$/, "");
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 1800);
      try {
        const [healthResponse, metaResponse] = await Promise.all([
          fetch(`${base}/api/health`, { signal: controller.signal, cache: "no-store" }),
          fetch(`${base}/api/meta`, { signal: controller.signal, cache: "no-store" })
        ]);
        if (!healthResponse.ok || !metaResponse.ok) throw new Error("ML health or metadata endpoint unavailable");
        const [health, meta] = await Promise.all([healthResponse.json(), metaResponse.json()]) as [Record<string, unknown>, Record<string, unknown>];
        const modelHash = typeof meta.modelArtifactSha256 === "string" && /^[a-f0-9]{64}$/.test(meta.modelArtifactSha256)
          ? meta.modelArtifactSha256
          : null;
        const modelVersion = typeof meta.modelVersion === "string" && meta.modelVersion.trim()
          ? meta.modelVersion
          : null;
        return {
          status: modelHash && modelVersion ? "PASS" : "BLOCKED",
          reason: modelHash && modelVersion ? null : "Çalışan ML metadata'sı model sürümü veya SHA-256 bütünlüğünü yayımlamıyor.",
          maxConcurrentPredictions: health.maxConcurrentPredictions ?? null,
          modelArtifactSha256: modelHash,
          modelVersion,
          catalogRevision: meta.catalogRevision ?? null,
          processedTrainingRows: meta.processedTrainingRows ?? null,
          trainingRows: meta.modelFitRows ?? meta.n_train_rows ?? null,
          modelFitRows: meta.modelFitRows ?? meta.n_train_rows ?? null,
          historicalMetrics: meta.metrics ?? null,
          metricsStatus: "historical_not_independently_verified",
          candidateRegistry: "NOT_TESTED",
          rollbackHistory: "NOT_TESTED"
        };
      } finally {
        clearTimeout(timeout);
      }
    } catch {
      return { status: "BLOCKED", reason: "ML servisine veya model metadata uç noktasına erişilemiyor.", maxConcurrentPredictions: null, modelArtifactSha256: null, modelVersion: null, trainingRows: null, historicalMetrics: null, metricsStatus: "NOT_TESTED", candidateRegistry: "NOT_TESTED", rollbackHistory: "NOT_TESTED" };
    }
  }

  async modelCandidates() {
    try { return { status: "PASS", ...(await this.callMlGovernance("GET", "/api/admin/models")) as Record<string, unknown> }; }
    catch (error) { return { status: "BLOCKED", candidates: [], reason: error instanceof Error ? error.message : "Aday model kayıtları okunamadı." }; }
  }

  async modelCandidateDetail(version: string) {
    return this.callMlGovernance("GET", `/api/admin/models/${encodeURIComponent(version)}`);
  }

  async modelHistory() {
    return this.prisma.auditLog.findMany({ where: { action: { startsWith: "model." } }, orderBy: { createdAt: "desc" }, take: 100,
      select: { id: true, action: true, entityId: true, beforeJson: true, afterJson: true, createdAt: true, actor: { select: { id: true, firstName: true, lastName: true } } } });
  }

  async performModelGovernance(action: "approve" | "activate" | "rollback", version: string | null, input: Record<string, string>, actorId: string, request: Request) {
    const reference = input.approvalReference?.trim();
    if (!reference || reference.length > 200) throw new ConflictException("Yönetici onay referansı gereklidir.");
    const audit = await this.prisma.auditLog.create({ data: { actorId, action: `model.${action}.requested`, entityType: "ModelRegistry", entityId: version ?? "active",
      afterJson: { approvalReference: reference, requestedAt: new Date().toISOString() }, ipAddress: request.ip } });
    try {
      const path = action === "rollback" ? "/api/admin/models/rollback" : `/api/admin/models/${encodeURIComponent(version ?? "")}/${action}`;
      const body: Record<string, string> = action === "rollback" || action === "approve" ? { approverId: actorId, approvalReference: reference } : { approvalReference: reference };
      const result = await this.callMlGovernance("POST", path, body);
      await this.prisma.auditLog.update({ where: { id: audit.id }, data: { action: `model.${action}.completed`, afterJson: { approvalReference: reference, result } as Prisma.InputJsonValue } });
      return result;
    } catch (error) {
      await this.prisma.auditLog.update({ where: { id: audit.id }, data: { action: `model.${action}.failed`, afterJson: { approvalReference: reference, errorType: error instanceof Error ? error.name : "UnknownError" } } }).catch(() => undefined);
      throw error;
    }
  }

  private async callMlGovernance(method: "GET" | "POST", path: string, payload?: Record<string, string>) {
    const secret = process.env.MODEL_APPROVAL_SECRET ?? "";
    if (Buffer.byteLength(secret) < 32) throw new ServiceUnavailableException("Model imza anahtarı yapılandırılmadığı için yönetim işlemi kapalı.");
    const body = payload ? JSON.stringify(payload) : "";
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const nonce = randomBytes(18).toString("base64url");
    const digest = createHash("sha256").update(body).digest("hex");
    const signature = createHmac("sha256", secret).update(`${method}\n${path}\n${timestamp}\n${nonce}\n${digest}`).digest("hex");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const response = await fetch(`${(process.env.ML_SERVICE_URL ?? "http://127.0.0.1:8000").replace(/\/$/, "")}${path}`, {
        method, cache: "no-store", signal: controller.signal,
        headers: { "X-KA-Timestamp": timestamp, "X-KA-Nonce": nonce, "X-KA-Signature": signature, ...(payload ? { "Content-Type": "application/json" } : {}) },
        ...(payload ? { body } : {})
      });
      const result = await response.json().catch(() => ({})) as Record<string, unknown>;
      if (!response.ok) {
        const message = typeof result.error === "string" ? result.error.slice(0, 300) : "Model yönetim servisi isteği reddetti.";
        if (response.status === 409 || response.status === 400) throw new ConflictException(message);
        throw new ServiceUnavailableException(message);
      }
      return result;
    } catch (error) {
      if (error instanceof ConflictException || error instanceof ServiceUnavailableException) throw error;
      throw new ServiceUnavailableException("Model yönetim servisine güvenli bağlantı kurulamadı.");
    } finally { clearTimeout(timer); }
  }

  async systemStatus() {
    const checks: Record<string, { status: string; detail?: string | number | null }> = {
      nextjs: { status: "PASS", detail: "Yönetim paneli isteği Next.js üzerinden render edildi." },
      nestjs: { status: "PASS", detail: "Admin health endpoint yanıt verdi." },
      postgresql: { status: "NOT_TESTED" },
      prismaMigration: { status: "NOT_TESTED" },
      ml: { status: "NOT_TESTED" }
    };
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      checks.postgresql = { status: "PASS", detail: "Bağlantı başarılı" };
    } catch {
      checks.postgresql = { status: "FAIL", detail: "Veritabanı bağlantısı kurulamadı" };
    }
    try {
      const rows = await this.prisma.$queryRaw<Array<{ applied: boolean }>>`
        SELECT EXISTS(SELECT 1 FROM "_prisma_migrations" WHERE migration_name = ${REQUIRED_MIGRATION} AND finished_at IS NOT NULL AND rolled_back_at IS NULL) AS "applied"
      `;
      checks.prismaMigration = { status: rows[0]?.applied ? "PASS" : "FAIL", detail: rows[0]?.applied ? REQUIRED_MIGRATION : "Beklenen migration uygulanmamış" };
    } catch {
      checks.prismaMigration = { status: "FAIL", detail: "Migration durumu okunamadı" };
    }
    const model = await this.modelStatus();
    checks.ml = { status: model.status, detail: typeof model.maxConcurrentPredictions === "number" ? model.maxConcurrentPredictions : null };
    const coverage = await this.prisma.marketListing.groupBy({ by: ["validationState"], _count: { _all: true } }).catch(() => []);
    const cpuBefore = process.cpuUsage();
    const timeBefore = performance.now();
    await new Promise((resolve) => setTimeout(resolve, 100));
    const cpuDelta = process.cpuUsage(cpuBefore);
    const elapsedMicros = Math.max(1, (performance.now() - timeBefore) * 1000);
    const processCpuPercent = Math.round(((cpuDelta.user + cpuDelta.system) / elapsedMicros) * 1000) / 10;
    const processMemoryMb = Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10;
    return {
      checkedAt: new Date().toISOString(),
      checks,
      ml: model,
      marketData: { status: coverage.length ? "PASS" : "BLOCKED", validationCounts: Object.fromEntries(coverage.map((item) => [item.validationState, item._count._all])) },
      securityAudit: { status: "NOT_TESTED", detail: "Son npm/pip denetim raporu bu oturumda yeniden çalıştırılmadı." },
      resourceTelemetry: { status: "PASS", scope: "nestjs_process", sampleWindowMs: 100, cpu: processCpuPercent, memory: processMemoryMb, memoryUnit: "MiB" },
      commercialReadiness: { status: "BLOCKED", percentage: null, reason: "Doğrulanmış satış benchmark'ı ve ticari kalibrasyon eksik." }
    };
  }

  async users() {
    const rows = await this.prisma.user.findMany({
      orderBy: [{ isActive: "desc" }, { email: "asc" }],
      select: { id: true, email: true, firstName: true, lastName: true, isActive: true, createdAt: true, roles: { select: { role: { select: { name: true } } } } }
    });
    return rows.map((user) => ({ ...user, roles: user.roles.map((link) => link.role.name) }));
  }

  async assignableUsers() {
    const rows = await this.prisma.user.findMany({
      where: { isActive: true, roles: { some: { role: { name: { in: ["OWNER", "MANAGER", "SALES_REP"] } } } } },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }], select: { id: true, firstName: true, lastName: true, email: true }
    });
    return rows;
  }

  async createUserAccount(input: { email: string; firstName: string; lastName: string; roles: RoleName[] }, actorId: string, request: Request) {
    const email = input.email.trim().toLocaleLowerCase("en-US");
    const rawToken = randomBytes(32).toString("base64url");
    const tokenHash = createHash("sha256").update(rawToken).digest("hex");
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
    const unusedPasswordHash = await bcrypt.hash(randomBytes(48).toString("base64url"), 12);
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const roles = [...new Set(input.roles)];
        if (!roles.length || roles.some((role) => !roleValues.includes(role))) throw new ConflictException("En az bir geçerli rol seçilmelidir.");
        const roleRows = await tx.role.findMany({ where: { name: { in: roles } } });
        if (roleRows.length !== roles.length) throw new ConflictException("Rol altyapısı eksik; kullanıcı oluşturulmadı.");
        const user = await tx.user.create({ data: { email, firstName: input.firstName.trim(), lastName: input.lastName.trim(), passwordHash: unusedPasswordHash, isActive: false } });
        await tx.userRole.createMany({ data: roleRows.map((role) => ({ userId: user.id, roleId: role.id })) });
        await tx.userAccessToken.create({ data: { userId: user.id, createdById: actorId, purpose: "account_activation", tokenHash, expiresAt } });
        await tx.auditLog.create({ data: { actorId, action: "admin.user.created", entityType: "User", entityId: user.id, afterJson: { email: user.email, roles, isActive: false, activationExpiresAt: expiresAt.toISOString(), delivery: "local_manual_only" }, ipAddress: request.ip } });
        return { userId: user.id };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      return { ...created, activationPath: `/admin/etkinlestir#token=${rawToken}`, expiresAt: expiresAt.toISOString(), delivery: "local_manual_only" as const };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new ConflictException("Bu e-posta ile kullanıcı zaten kayıtlı.");
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") throw new ConflictException("Kullanıcı oluşturma eşzamanlı başka bir işlemle çakıştı.");
      throw error;
    }
  }

  async createPasswordReset(userId: string, actorId: string, request: Request) {
    const rawToken = randomBytes(32).toString("base64url");
    const tokenHash = createHash("sha256").update(rawToken).digest("hex");
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
    const result = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { id: userId }, select: { id: true, email: true, isActive: true } });
      if (!user) throw new NotFoundException("Kullanıcı bulunamadı.");
      if (!user.isActive) throw new ConflictException("Devre dışı hesap parola sıfırlayamaz; yeni etkinleştirme bağlantısı üretin.");
      await tx.user.update({ where: { id: userId }, data: { sessionVersion: { increment: 1 } } });
      await tx.userAccessToken.create({ data: { userId, createdById: actorId, purpose: "password_reset", tokenHash, expiresAt } });
      await tx.auditLog.create({ data: { actorId, action: "admin.user.password-reset.created", entityType: "User", entityId: userId, afterJson: { expiresAt: expiresAt.toISOString(), sessionsRevoked: true, delivery: "local_manual_only" }, ipAddress: request.ip } });
      return { email: user.email };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return { userId, ...result, resetPath: `/admin/parola-yenile#token=${rawToken}`, expiresAt: expiresAt.toISOString(), delivery: "local_manual_only" as const };
  }

  async createActivationLink(userId: string, actorId: string, request: Request) {
    const rawToken = randomBytes(32).toString("base64url");
    const tokenHash = createHash("sha256").update(rawToken).digest("hex");
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
    await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { id: userId }, select: { id: true, isActive: true } });
      if (!user) throw new NotFoundException("Kullanıcı bulunamadı.");
      if (user.isActive) throw new ConflictException("Etkin hesabın etkinleştirme bağlantısı yenilenemez; parola sıfırlama kullanın.");
      await tx.userAccessToken.updateMany({ where: { userId, purpose: "account_activation", usedAt: null }, data: { usedAt: new Date() } });
      await tx.userAccessToken.create({ data: { userId, createdById: actorId, purpose: "account_activation", tokenHash, expiresAt } });
      await tx.auditLog.create({ data: { actorId, action: "admin.user.activation.resent", entityType: "User", entityId: userId, afterJson: { expiresAt: expiresAt.toISOString(), previousLinksInvalidated: true, delivery: "local_manual_only" }, ipAddress: request.ip } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return { userId, activationPath: `/admin/etkinlestir#token=${rawToken}`, expiresAt: expiresAt.toISOString(), delivery: "local_manual_only" as const };
  }

  async revokeUserSessions(userId: string, actorId: string, request: Request) {
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { id: userId }, select: { id: true } });
      if (!user) throw new NotFoundException("Kullanıcı bulunamadı.");
      await tx.user.update({ where: { id: userId }, data: { sessionVersion: { increment: 1 } } });
      await tx.auditLog.create({ data: { actorId, action: "admin.user.sessions.revoked", entityType: "User", entityId: userId, afterJson: { revokedAt: new Date().toISOString() }, ipAddress: request.ip } });
      return { userId, revoked: true };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async updateUserRoles(userId: string, requestedRoles: unknown, actorId: string, request: Request) {
    if (!Array.isArray(requestedRoles) || requestedRoles.length < 1 || requestedRoles.some((role) => !roleValues.includes(role as never))) {
      throw new ConflictException("En az bir geçerli rol seçilmelidir.");
    }
    const roles = [...new Set(requestedRoles as RoleName[])];
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.lockOwnerInvariant(tx);
        const user = await tx.user.findUnique({ where: { id: userId }, include: { roles: { include: { role: true } } } });
        if (!user) throw new NotFoundException("Kullanıcı bulunamadı.");
        const previous = user.roles.map((link) => link.role.name);
        if (previous.includes("OWNER") && !roles.includes("OWNER") && user.isActive) await this.ensureAnotherOwner(tx, user.id);
        const roleRows = await tx.role.findMany({ where: { name: { in: roles } } });
        if (roleRows.length !== roles.length) throw new ConflictException("Rol altyapısı eksik; değişiklik uygulanmadı.");
        await tx.userRole.deleteMany({ where: { userId } });
        await tx.userRole.createMany({ data: roleRows.map((role) => ({ userId, roleId: role.id })) });
        await tx.user.update({ where: { id: userId }, data: { sessionVersion: { increment: 1 } } });
        await tx.auditLog.create({ data: { actorId, action: "admin.user.roles.updated", entityType: "User", entityId: userId, beforeJson: { roles: previous }, afterJson: { roles }, ipAddress: request.ip } });
        return { userId, roles };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") throw new ConflictException("Kullanıcı yetkileri eşzamanlı değişti; yeniden yükleyin.");
      throw error;
    }
  }

  async updateUserActive(userId: string, active: unknown, actorId: string, request: Request) {
    if (typeof active !== "boolean") throw new ConflictException("Hesap durumu true/false olmalıdır.");
    if (userId === actorId && !active) throw new ConflictException("Kendi oturumunuzu devre dışı bırakamazsınız.");
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.lockOwnerInvariant(tx);
        const user = await tx.user.findUnique({ where: { id: userId }, include: { roles: { include: { role: true } } } });
        if (!user) throw new NotFoundException("Kullanıcı bulunamadı.");
        if (user.isActive === active) return { userId, isActive: active };
        if (active) throw new ConflictException("Yeni hesap yalnızca süreli tek kullanımlık etkinleştirme bağlantısıyla etkinleştirilebilir.");
        if (!active && user.roles.some((link) => link.role.name === "OWNER")) await this.ensureAnotherOwner(tx, user.id);
        await tx.user.update({ where: { id: userId }, data: { isActive: active, sessionVersion: { increment: 1 } } });
        await tx.auditLog.create({ data: { actorId, action: "admin.user.active.updated", entityType: "User", entityId: userId, beforeJson: { isActive: user.isActive }, afterJson: { isActive: active }, ipAddress: request.ip } });
        return { userId, isActive: active };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") throw new ConflictException("Hesap durumu eşzamanlı değişti; yeniden deneyin.");
      throw error;
    }
  }

  private async ensureAnotherOwner(tx: Prisma.TransactionClient, excludedUserId: string) {
    const count = await tx.user.count({ where: { id: { not: excludedUserId }, isActive: true, roles: { some: { role: { name: "OWNER" } } } } });
    if (count < 1) throw new ConflictException("Sistemde en az bir etkin OWNER kalmalıdır.");
  }

  private async lockOwnerInvariant(tx: Prisma.TransactionClient) {
    // Serialize account and role changes on the OWNER row so concurrent edits
    // cannot both observe the other OWNER as active and remove the last one.
    await tx.$queryRaw`SELECT "id" FROM "Role" WHERE "name" = 'OWNER'::"RoleName" FOR UPDATE`;
  }
}
