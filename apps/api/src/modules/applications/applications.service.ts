import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { createHash, createHmac } from "node:crypto";
import type { ApplicationStatus, ValuationDraft, ValuationResult } from "@kingsauto/shared";
import { PrismaService } from "../prisma/prisma.service";
import { preliminaryValuationWarning, PricingService } from "../pricing/pricing.service";

type ApplicationFilters = {
  status?: ApplicationStatus;
  query?: string;
  reviewPending?: boolean;
  order?: "asc" | "desc";
  dateFrom?: Date;
  dateBefore?: Date;
  brand?: string;
  model?: string;
};

type CustomerValuationSummary = {
  marketLow: number;
  marketHigh: number;
  confidence: ValuationResult["confidence"];
  manualReviewRequired: boolean;
  commercialOfferEligible: false;
  preliminary: true;
  warning: string;
};

export function applicationReferenceForId(id: string): string {
  return `KNG-MTR-${id.toUpperCase()}`;
}

@Injectable()
export class ApplicationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pricing: PricingService
  ) {}

  async create(draft: ValuationDraft, idempotencyKey: string) {
    const idempotencyScope = this.idempotencyScope(draft);
    const idempotencyPayloadHash = createHash("sha256").update(this.canonicalJson(draft)).digest("hex");
    const { catalogCombinationId, drivetrain, ...vehicleData } = draft.vehicle;
    void drivetrain;
    const replay = await this.replayApplication(idempotencyScope, idempotencyKey, idempotencyPayloadHash);
    if (replay) return replay;

    const valuation = await this.pricing.estimate(draft);
    try {
      return await this.prisma.$transaction(async (tx) => {
      const customer = await tx.customer.create({
        data: {
          firstName: draft.customer.firstName,
          lastName: draft.customer.lastName,
          phone: draft.customer.phone,
          city: draft.customer.city
        }
      });

      const application = await tx.customerApplication.create({
        data: {
          customerId: customer.id,
          idempotencyScope,
          idempotencyKey,
          idempotencyPayloadHash,
          idempotencyExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          status: "new",
          manualReviewRequired: valuation === null || valuation.manualReviewRequired,
          manualReviewReason: valuation === null
            ? "catalog_technical_mapping_unverified"
            : valuation.manualReviewRequired ? "manual_review_required" : null,
          vehicle: {
            create: {
              ...vehicleData,
              catalogCombination: { connect: { id: catalogCombinationId } },
              tramerAmount: draft.damage.tramerAmount,
              heavyDamageRecord: draft.damage.heavyDamageRecord,
              accidentHistory: draft.damage.accidentHistory,
              mechanicalIssues: draft.damage.mechanicalIssues,
              brokenEquipment: draft.damage.brokenEquipment,
              authorizedServiceHistory: draft.damage.authorizedServiceHistory,
              maintenanceHistory: draft.damage.maintenanceHistory,
              inspectionValidUntil: draft.damage.inspectionValidUntil ? new Date(draft.damage.inspectionValidUntil) : null,
              tireCondition: draft.damage.tireCondition,
              spareKey: draft.damage.spareKey,
              commercialUseHistory: draft.damage.commercialUseHistory,
              smoking: draft.damage.smoking,
              partConditions: {
                create: Object.entries(draft.parts).map(([partKey, condition]) => ({ partKey, condition }))
              },
              equipment: {
                create: await this.resolveEquipment(draft.equipment, tx)
              }
            }
          },
          ...(valuation ? { valuation: {
            create: {
              marketLow: valuation.marketLow,
              marketHigh: valuation.marketHigh,
              offerLow: valuation.offerLow,
              offerHigh: valuation.offerHigh,
              quickSale: valuation.quickSale,
              confidence: valuation.confidence,
              calculationTrace: {
                ...valuation.audit,
                manualReviewReasons: valuation.manualReviewReasons,
                commercialRisk: valuation.commercialRisk
              } as unknown as Prisma.InputJsonValue,
              responseSnapshot: valuation as unknown as Prisma.InputJsonValue,
              requestFingerprint: valuation.audit.requestFingerprint,
              modelArtifactSha256: valuation.audit.modelArtifactSha256,
              catalogRevision: valuation.audit.catalogRevision,
              policyVersion: `${valuation.audit.policies.damage.id}@${valuation.audit.policies.damage.version};${valuation.audit.policies.equipment.id}@${valuation.audit.policies.equipment.version}`,
              manualReviewRequired: valuation.manualReviewRequired,
              commercialOfferEligible: valuation.commercialOfferEligible,
              explanation:
                "Gösterilen değer bilgilendirme amacı taşıyan bir fiyat aralığıdır. Kesin teklif, MOTORS tarafından gerçekleştirilecek inceleme ve ekspertiz sonrasında belirlenir."
            }
          } } : {}),
          statusHistory: {
            create: { toStatus: "new" }
          }
        },
        include: { valuation: true }
      });

      await this.createConsents(customer.id, draft, tx);

      await tx.auditLog.create({
        data: {
          action: "application.created",
          entityType: "CustomerApplication",
          entityId: application.id,
          afterJson: { status: "new" }
        }
      });

      return {
        applicationId: application.id,
        reference: applicationReferenceForId(application.id),
        // A manual-review flag remains independent from a successful market estimate.
        // The commercial offer guard is enforced separately and remains false.
        valuation: this.customerValuationSummary(valuation),
        manualReviewRequired: valuation === null || valuation.manualReviewRequired,
        manualReviewReason: valuation === null
          ? "catalog_technical_mapping_unverified"
          : valuation.manualReviewRequired ? "manual_review_required" : null
      };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const concurrentReplay = await this.replayApplication(idempotencyScope, idempotencyKey, idempotencyPayloadHash);
        if (concurrentReplay) return concurrentReplay;
      }
      throw error;
    }
  }

  private idempotencyScope(draft: ValuationDraft) {
    const secret = process.env.SESSION_SECRET;
    if (!secret || secret.length < 32) throw new Error("SESSION_SECRET is required for application idempotency.");
    const phone = draft.customer.phone.replace(/\D/g, "");
    return createHmac("sha256", secret).update(`application:v2:${phone}`).digest("hex");
  }

  private customerValuationSummary(valuation: ValuationResult | null): CustomerValuationSummary | null {
    if (!valuation) return null;
    return {
      marketLow: valuation.marketLow,
      marketHigh: valuation.marketHigh,
      confidence: valuation.confidence,
      manualReviewRequired: valuation.manualReviewRequired,
      commercialOfferEligible: false,
      preliminary: true,
      warning: preliminaryValuationWarning(valuation)
    };
  }

  private canonicalJson(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map((item) => this.canonicalJson(item)).join(",")}]`;
    if (value && typeof value === "object") {
      const record = value as Record<string, unknown>;
      return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${this.canonicalJson(record[key])}`).join(",")}}`;
    }
    return JSON.stringify(value);
  }

  private async replayApplication(scope: string, key: string, payloadHash: string) {
    const existing = await this.prisma.customerApplication.findUnique({
      where: { idempotencyScope_idempotencyKey: { idempotencyScope: scope, idempotencyKey: key } },
      include: { valuation: true }
    });
    if (!existing) return null;
    if (existing.idempotencyExpiresAt && existing.idempotencyExpiresAt <= new Date()) {
      throw new ConflictException("Başvuru tekrar anahtarının süresi doldu. Yeni bir gönderim başlatın.");
    }
    if (existing.idempotencyPayloadHash !== payloadHash) {
      throw new ConflictException("Bu Idempotency-Key farklı bir başvuru içeriğiyle kullanılmış.");
    }
    const snapshot = existing.valuation?.responseSnapshot as unknown as ValuationResult | null;
    if (!snapshot && !existing.manualReviewRequired) throw new ConflictException("Başvuru sonucu tekrar oynatılamıyor; destek ekibiyle iletişime geçin.");
    const manualReviewRequired = existing.manualReviewRequired || Boolean(existing.valuation?.manualReviewRequired);
    return {
      applicationId: existing.id,
      reference: applicationReferenceForId(existing.id),
      valuation: this.customerValuationSummary(snapshot),
      manualReviewRequired,
      manualReviewReason: manualReviewRequired ? "manual_review_required" : existing.manualReviewReason
    };
  }

  async list(input: ApplicationFilters & { page: number; pageSize: number }, assignedUserId?: string) {
    const where = this.applicationWhere(input, assignedUserId);
    const [items, total] = await Promise.all([
      this.prisma.customerApplication.findMany({
        where, orderBy: { createdAt: input.order ?? "desc" }, skip: (input.page - 1) * input.pageSize,
        take: input.pageSize,
        include: { customer: true, vehicle: true, valuation: true, assignedUser: { select: { id: true, firstName: true, lastName: true } } }
      }),
      this.prisma.customerApplication.count({ where })
    ]);
    return {
      items: items.map((item) => ({ ...item, manualReviewRequired: item.manualReviewRequired || Boolean(item.valuation?.manualReviewRequired), reference: applicationReferenceForId(item.id) })),
      total,
      page: input.page,
      pageSize: input.pageSize,
      pageCount: Math.ceil(total / input.pageSize)
    };
  }

  async exportCsv(input: ApplicationFilters, assignedUserId?: string) {
    const where = this.applicationWhere(input, assignedUserId);
    const total = await this.prisma.customerApplication.count({ where });
    if (total > 10_000) throw new BadRequestException("Dışa aktarma en fazla 10.000 kayıt için destekleniyor; filtreyi daraltın.");
    const records = await this.prisma.customerApplication.findMany({
      where, orderBy: { createdAt: "desc" }, take: 10_000,
      include: { customer: true, vehicle: true, valuation: true }
    });
    const fields = ["Başvuru ID", "Başvuru tarihi", "Durum", "Ad", "Soyad", "Telefon", "E-posta", "Şehir", "Marka", "Model", "Yıl", "Km", "Tramer", "Ağır hasar", "Piyasa alt", "Piyasa üst", "İnceleme gerekli"];
    const encode = (value: unknown) => {
      let text = value == null ? "" : String(value);
      if (/^[\u0000-\u0020]*[=+\-@]/.test(text)) text = `'${text}`;
      return `"${text.replace(/"/g, '""')}"`;
    };
    const rows = records.map((record) => [record.id, record.createdAt.toISOString(), record.status, record.customer.firstName,
      record.customer.lastName, record.customer.phone, record.customer.email, record.customer.city, record.vehicle?.brand,
      record.vehicle?.model, record.vehicle?.modelYear, record.vehicle?.mileage, record.vehicle?.tramerAmount,
      record.vehicle?.heavyDamageRecord ? "Evet" : "Hayır", record.valuation?.marketLow, record.valuation?.marketHigh,
      record.manualReviewRequired || record.valuation?.manualReviewRequired ? "Evet" : "Hayır"].map(encode).join(","));
    return `\uFEFF${[fields.map(encode).join(","), ...rows].join("\r\n")}`;
  }

  private applicationWhere(input: ApplicationFilters, assignedUserId?: string): Prisma.CustomerApplicationWhereInput {
    return {
      ...(input.status ? { status: input.status } : {}),
      ...((input.reviewPending || input.query) ? { AND: [
        ...(input.reviewPending ? [{ OR: [
          { manualReviewRequired: true },
          { valuation: { is: { manualReviewRequired: true, reviewedAt: null } } }
        ] }] : []),
        ...(input.query ? [{ OR: [
          { customer: { is: { firstName: { contains: input.query, mode: "insensitive" as const } } } },
          { customer: { is: { lastName: { contains: input.query, mode: "insensitive" as const } } } },
          { customer: { is: { phone: { contains: input.query } } } },
          { customer: { is: { email: { contains: input.query, mode: "insensitive" as const } } } },
          { vehicle: { is: { brand: { contains: input.query, mode: "insensitive" as const } } } },
          { vehicle: { is: { model: { contains: input.query, mode: "insensitive" as const } } } }
        ] }] : [])
      ] } : {}),
      ...(assignedUserId ? { assignedUserId } : {}),
      ...(input.dateFrom || input.dateBefore ? { createdAt: { ...(input.dateFrom ? { gte: input.dateFrom } : {}), ...(input.dateBefore ? { lt: input.dateBefore } : {}) } } : {}),
      ...(input.brand || input.model ? { vehicle: { is: { ...(input.brand ? { brand: { contains: input.brand, mode: "insensitive" as const } } : {}), ...(input.model ? { model: { contains: input.model, mode: "insensitive" as const } } : {}) } } } : {}),
    };
  }

  async assign(id: string, assignedUserId: string | null, actorId: string, ipAddress?: string) {
    return this.prisma.$transaction(async (tx) => {
      const application = await tx.customerApplication.findUnique({ where: { id }, select: { id: true, assignedUserId: true } });
      if (!application) throw new NotFoundException("Başvuru bulunamadı.");
      if (assignedUserId) {
        const assignee = await tx.user.findFirst({
          where: { id: assignedUserId, isActive: true, roles: { some: { role: { name: { in: ["OWNER", "MANAGER", "SALES_REP"] } } } } }, select: { id: true }
        });
        if (!assignee) throw new BadRequestException("Aktif satış veya yönetim kullanıcısı seçilmelidir.");
      }
      const updated = await tx.customerApplication.update({ where: { id }, data: { assignedUserId }, include: { assignedUser: { select: { id: true, firstName: true, lastName: true } } } });
      await tx.auditLog.create({ data: { actorId, action: "application.assigned", entityType: "CustomerApplication", entityId: id, beforeJson: { assignedUserId: application.assignedUserId }, afterJson: { assignedUserId }, ipAddress } });
      return updated;
    });
  }

  async detail(id: string) {
    const application = await this.prisma.customerApplication.findUnique({
      where: { id },
      include: {
        customer: true,
        vehicle: { include: { partConditions: true, equipment: { include: { equipment: true } } } },
        valuation: true,
        offers: true,
        appointments: true,
        photos: true,
        notes: true,
        statusHistory: true
      }
    });
    if (!application) throw new NotFoundException("Başvuru bulunamadı.");
    return { ...application, reference: applicationReferenceForId(application.id) };
  }

  async updateStatus(id: string, status: ApplicationStatus, actorId?: string, ipAddress?: string) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.customerApplication.findUnique({ where: { id } });
      if (!current) throw new NotFoundException("Başvuru bulunamadı.");
      const updated = await tx.customerApplication.update({
        where: { id },
        data: { status, statusHistory: { create: { fromStatus: current.status, toStatus: status } } }
      });
      await tx.auditLog.create({ data: { actorId, action: "application.status.updated", entityType: "CustomerApplication", entityId: id, beforeJson: { status: current.status }, afterJson: { status }, ipAddress } });
      return updated;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async addSystemNote(id: string, body: string, actorId: string, ipAddress?: string) {
    return this.prisma.$transaction(async (tx) => {
      if (!await tx.customerApplication.findUnique({ where: { id }, select: { id: true } })) throw new NotFoundException("Başvuru bulunamadı.");
      const note = await tx.conversationNote.create({ data: { applicationId: id, authorId: actorId, body } });
      await tx.auditLog.create({ data: { actorId, action: "application.note.created", entityType: "CustomerApplication", entityId: id, afterJson: { noteId: note.id }, ipAddress } });
      return note;
    });
  }

  async addOffer(id: string, amount: number, note?: string, actorId?: string, ipAddress?: string) {
    if (!Number.isFinite(amount) || amount <= 0) throw new BadRequestException("Teklif tutarı pozitif ve geçerli bir sayı olmalıdır.");
    try {
      return await this.prisma.$transaction(async (tx) => {
        const application = await tx.customerApplication.findUnique({ where: { id }, include: { valuation: true, offers: { take: 1 } } });
        if (!application) throw new NotFoundException("Başvuru bulunamadı.");
        if (application.valuation?.commercialOfferEligible !== true) {
          throw new ForbiddenException("Bu değerleme kalibre edilmiş fiyat politikasıyla ticari teklif için uygun değil. Manuel inceleme bu uygunluğu değiştirmez.");
        }
        if (application.valuation.manualReviewRequired && !application.valuation.reviewedAt) {
          throw new ForbiddenException("Bu değerleme manuel inceleme bekliyor. OWNER veya MANAGER onayı olmadan teklif kaydedilemez.");
        }
        if (application.offers.length) throw new ConflictException("Bu başvuru için teklif zaten oluşturulmuş.");
        const offer = await tx.offer.create({ data: { applicationId: id, amount, note } });
        await tx.customerApplication.update({
          where: { id },
          data: { status: "offerMade", statusHistory: { create: { fromStatus: application.status, toStatus: "offerMade" } } }
        });
        await tx.auditLog.create({
          data: { actorId, action: "application.offer.created", entityType: "CustomerApplication", entityId: id, afterJson: { offerId: offer.id, amount }, ipAddress }
        });
        return offer;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") {
        throw new ConflictException("Teklif durumu eşzamanlı değişti; başvuruyu yenileyip tekrar deneyin.");
      }
      throw error;
    }
  }

  async reviewValuation(id: string, reviewerId: string, evidence: string) {
    const application = await this.prisma.customerApplication.findUnique({ where: { id }, include: { valuation: true } });
    if (!application) throw new NotFoundException("Başvuru bulunamadı.");
    const previousValuation = application.valuation;
    if (!previousValuation) throw new NotFoundException("Başvuruya ait değerleme bulunamadı.");
    if (!previousValuation.manualReviewRequired) throw new ForbiddenException("Bu değerleme manuel inceleme gerektirmiyor.");
    if (evidence.trim().length < 12 || evidence.length > 1000) throw new ForbiddenException("İnceleme kanıtı 12-1000 karakter arasında olmalıdır.");
    return this.prisma.$transaction(async (tx) => {
      const result = await tx.valuationResult.update({
        where: { applicationId: id },
        data: { reviewedAt: new Date(), reviewedById: reviewerId, reviewEvidence: evidence.trim() }
      });
      await tx.auditLog.create({
        data: {
          actorId: reviewerId,
          action: "valuation.reviewed",
          entityType: "ValuationResult",
          entityId: result.id,
          beforeJson: { manualReviewRequired: previousValuation.manualReviewRequired, reviewedAt: previousValuation.reviewedAt?.toISOString() ?? null },
          afterJson: { reviewedAt: result.reviewedAt?.toISOString(), evidenceLength: evidence.trim().length }
        }
      });
      return result;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async addAppointment(id: string, startsAt: string, location: string, note?: string, actorId?: string, ipAddress?: string) {
    return this.prisma.$transaction(async (tx) => {
      const application = await tx.customerApplication.findUnique({ where: { id } });
      if (!application) throw new NotFoundException("Başvuru bulunamadı.");
      const appointment = await tx.appointment.create({ data: { applicationId: id, startsAt: new Date(startsAt), location, note } });
      await tx.customerApplication.update({
        where: { id },
        data: { status: "appointmentScheduled", statusHistory: { create: { fromStatus: application.status, toStatus: "appointmentScheduled" } } }
      });
      await tx.auditLog.create({ data: { actorId, action: "application.appointment.created", entityType: "CustomerApplication", entityId: id, afterJson: { appointmentId: appointment.id, startsAt, location }, ipAddress } });
      return appointment;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  private async resolveEquipment(keys: string[], tx: Prisma.TransactionClient) {
    const options = await tx.equipmentOption.findMany({ where: { key: { in: keys } } });
    return options.map((option) => ({ equipment: { connect: { id: option.id } } }));
  }

  private async createConsents(customerId: string, draft: ValuationDraft, tx: Prisma.TransactionClient) {
    const textVersion = "mvp-2026-07-17";
    await tx.consentRecord.createMany({
      data: [
        {
          customerId,
          type: "kvkkNotice",
          granted: draft.consents.kvkkNotice,
          textVersion,
          textSnapshot: "KVKK aydınlatma metnini okudum."
        },
        {
          customerId,
          type: "offerContact",
          granted: draft.consents.offerContact,
          textVersion,
          textSnapshot: "MOTORS'un teklif amacıyla benimle iletişime geçmesini kabul ediyorum."
        },
        {
          customerId,
          type: "marketing",
          granted: draft.consents.marketing,
          textVersion,
          textSnapshot: "Ticari elektronik ileti gönderilmesini kabul ediyorum."
        }
      ]
    });
  }
}
