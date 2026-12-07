import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, OnModuleInit, ServiceUnavailableException } from "@nestjs/common";
import { createHash, createHmac, randomBytes } from "node:crypto";
import type { Request } from "express";
import { equipmentValues, vehicleCatalogCombinations, vehicleCatalogRevision, vehicleCatalogSupportSnapshot, vehicleCatalogVariants, type DirectValuationInput, type Equipment } from "@kingsauto/shared";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { classifyImportRows, importFingerprint, importRowsForProposal, parseImportFile } from "./catalog-import";

type CatalogVariant = { id: string; brand: string; series: string; label: string; yearFrom: number; yearTo: number | null; bodyType: string; fuelType: string; transmission: string; engineSize: string; enginePower: string; drivetrain: string; equipmentPackage: string };
type CatalogCombination = { id: string; variantId: string; modelYear: number; support: { status: string; datasetRows: number | null; trainingRows: number | null; modelFeatureMappingStatus: string; modelFeatures: Record<string, string | number | null> | null }; verifiedVehicleSpecs?: { engineCc: number; enginePowerPs: number | null; enginePowerHp: number | null; engineSize: string; enginePower: string; bodyType: string; drivetrain: string; source: string; verifiedAt: string }; modelFeatureMappingEvidence?: { kind: string; source: string; sourceSha256: string; metadataLabel: string; metadataYearFrom: number; metadataYearTo: number; catalogYearFrom: number; catalogYearTo: number; optionCount: number; trainingRowsInRange: number } };
type CatalogFitment = { combinationId: string; equipmentKey: string; kind: "standard" | "optional" | "unavailable"; evidenceReference: string; verifiedAt: string; verifier: { id: string; firstName: string; lastName: string } };
export type CatalogPackage = { schemaVersion: number; catalogRevision: string; source: Record<string, unknown>; supportSnapshot: { id: string; [key: string]: unknown }; variants: CatalogVariant[]; combinations: CatalogCombination[]; equipmentFitments: CatalogFitment[] };

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}
function digest(value: unknown): string { return createHash("sha256").update(canonical(value)).digest("hex"); }
function semantic(value: string): string { return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("tr-TR").replace(/ı/g, "i").replace(/[^a-z0-9]+/g, ""); }
function validHttps(value: unknown): value is string { if (typeof value !== "string") return false; try { const url = new URL(value); return url.protocol === "https:" && Boolean(url.hostname); } catch { return false; } }
function clonePackage(value: CatalogPackage): CatalogPackage { return structuredClone(value); }

@Injectable()
export class CatalogService implements OnModuleInit {
  private readonly logger = new Logger(CatalogService.name);
  private syncStatus: "ready" | "blocked" = "blocked";
  private syncRevision: string | null = null;
  private readonly packageCache = new Map<string, { package: CatalogPackage; sha256: string }>();

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    try {
      await this.bootstrapIfEmpty();
      const active = await this.getActiveCatalog();
      await this.stageInMl(active.package, active.sha256);
      await this.activateInMl(active.catalogRevision, active.sha256);
      this.syncRevision = active.catalogRevision;
      this.syncStatus = "ready";
    } catch (error) {
      this.syncStatus = "blocked";
      this.logger.error(`Kanonik katalog ML ile eşitlenemedi: ${error instanceof Error ? error.message : "bilinmeyen hata"}`);
    }
  }

  private async bootstrapIfEmpty() {
    const pointer = await this.prisma.catalogActivePointer.findUnique({ where: { id: "active" } });
    if (pointer) return;
    const [variants, combinations, fitments] = await Promise.all([
      this.prisma.vehicleCatalogVariant.findMany({ orderBy: { id: "asc" } }),
      this.prisma.vehicleCatalogCombination.findMany({ orderBy: { id: "asc" } }),
      this.prisma.vehicleEquipmentFitment.findMany({ orderBy: [{ combinationId: "asc" }, { equipmentKey: "asc" }], include: { verifier: { select: { id: true, firstName: true, lastName: true } } } })
    ]);
    if (variants.length !== vehicleCatalogVariants.length || combinations.length !== vehicleCatalogCombinations.length
      || variants.some((row) => row.catalogRevision !== vehicleCatalogRevision) || combinations.some((row) => row.catalogRevision !== vehicleCatalogRevision)) {
      throw new Error("Başlangıç kataloğu veritabanındaki varyantlar veya kombinasyonlarla birebir eşleşmiyor; aktif işaretçi oluşturulmadı.");
    }
    const packageValue: CatalogPackage = {
      schemaVersion: 1,
      catalogRevision: vehicleCatalogRevision,
      source: { kind: "legacy-catalog-bootstrap", sourceCaptureDate: null },
      supportSnapshot: vehicleCatalogSupportSnapshot as unknown as CatalogPackage["supportSnapshot"],
      variants: vehicleCatalogVariants as CatalogVariant[],
      combinations: vehicleCatalogCombinations as CatalogCombination[],
      equipmentFitments: fitments.map((item) => ({ combinationId: item.combinationId, equipmentKey: item.equipmentKey, kind: item.kind, evidenceReference: item.evidenceReference,
        verifiedAt: item.verifiedAt.toISOString(), verifier: item.verifier }))
    };
    const byVariant = new Map(variants.map((row) => [row.id, row]));
    for (const variant of packageValue.variants) {
      const row = byVariant.get(variant.id);
      if (!row || [row.brand, row.series, row.label, row.bodyType, row.fuelType, row.transmission, row.engineSize, row.enginePower, row.drivetrain, row.equipmentPackage]
        .some((value, index) => value !== [variant.brand, variant.series, variant.label, variant.bodyType, variant.fuelType, variant.transmission, variant.engineSize, variant.enginePower, variant.drivetrain, variant.equipmentPackage][index])) {
        throw new Error(`Başlangıç kataloğu varyant kimliği/tekniği eşleşmiyor: ${variant.id}`);
      }
    }
    const byCombination = new Map(combinations.map((row) => [row.id, row]));
    for (const item of packageValue.combinations) {
      const row = byCombination.get(item.id);
      if (!row || row.variantId !== item.variantId || row.modelYear !== item.modelYear || row.supportSnapshotId !== packageValue.supportSnapshot.id
        || row.supportStatus !== item.support.status || row.datasetRows !== item.support.datasetRows || row.trainingRows !== item.support.trainingRows
        || row.modelFeatureMappingStatus !== item.support.modelFeatureMappingStatus) throw new Error(`Başlangıç kataloğu kombinasyon kimliği/desteği eşleşmiyor: ${item.id}`);
    }
    const sha256 = digest(packageValue);
    await this.prisma.$transaction(async (tx) => {
      const current = await tx.catalogActivePointer.findUnique({ where: { id: "active" } });
      if (current) return;
      await tx.catalogRelease.create({ data: { revision: packageValue.catalogRevision, sha256, package: packageValue as unknown as Prisma.InputJsonValue,
        schemaVersion: packageValue.schemaVersion, variantCount: packageValue.variants.length, combinationCount: packageValue.combinations.length, status: "active", activatedAt: new Date() } });
      await tx.catalogActivePointer.create({ data: { id: "active", revision: packageValue.catalogRevision } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  getSynchronizationStatus() { return { status: this.syncStatus, catalogRevision: this.syncRevision }; }

  async getActiveCatalog() {
    const pointer = await this.prisma.catalogActivePointer.findUnique({ where: { id: "active" }, select: { revision: true } });
    if (!pointer) throw new ServiceUnavailableException("Aktif katalog sürümü başlatılmadı.");
    let cached = this.packageCache.get(pointer.revision);
    if (!cached) {
      const release = await this.prisma.catalogRelease.findUnique({ where: { revision: pointer.revision } });
      if (!release) throw new ServiceUnavailableException("Aktif katalog sürüm paketi bulunamadı.");
      const packageValue = release.package as unknown as CatalogPackage;
      if (digest(packageValue) !== release.sha256 || packageValue.catalogRevision !== pointer.revision) throw new ServiceUnavailableException("Aktif katalog bütünlük doğrulaması başarısız.");
      cached = { package: packageValue, sha256: release.sha256 };
      this.packageCache.set(pointer.revision, cached);
    }
    return { catalogRevision: pointer.revision, sha256: cached.sha256, package: cached.package };
  }

  previewImport(name: string, bytes: Buffer) {
    const activePromise = this.getActiveCatalog();
    return activePromise.then((active) => {
      const records = parseImportFile(name, bytes);
      const result = classifyImportRows(records, active.package);
      return { baseRevision: active.catalogRevision, activeSha256: active.sha256,
        previewFingerprint: importFingerprint(active.catalogRevision, active.sha256, bytes), ...result };
    });
  }

  async createImportPackageProposal(actorId: string, name: string, bytes: Buffer, baseRevision: string, previewToken: string, request: Request) {
    const active = await this.getActiveCatalog();
    if (baseRevision !== active.catalogRevision || previewToken !== importFingerprint(baseRevision, active.sha256, bytes)) {
      throw new ConflictException("Önizleme taban kataloğu veya dosya değişti; güncel katalogla yeniden önizleyin.");
    }
    const parsed = parseImportFile(name, bytes);
    const classified = classifyImportRows(parsed, active.package);
    const rows = importRowsForProposal(classified);
    if (!rows.length) throw new ConflictException("İzin ve teknik kanıtı doğrulanmış, yeni ve geçerli kayıt bulunamadı.");
    const candidate = structuredClone(active.package);
    const source = { ...candidate.source } as Record<string, unknown>;
    const evidence = { ...(source.importRecords as Record<string, Record<string, unknown>> | undefined) };
    const variantKey = (row: typeof rows[number]) => [row.brand, row.series, row.label, row.bodyType, row.fuelType, row.transmission, row.engineSize, row.enginePower, row.drivetrain, row.equipmentPackage].map((item) => item.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("tr-TR").replace(/ı/g, "i").replace(/[^a-z0-9]+/g, "")).join("|");
    for (const row of rows) {
      let variant = candidate.variants.find((item) => variantKey({ ...row }) === variantKey({ ...row }) && [item.brand, item.series, item.label, item.bodyType, item.fuelType, item.transmission, item.engineSize, item.enginePower, item.drivetrain, item.equipmentPackage].map((item) => item.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("tr-TR").replace(/ı/g, "i").replace(/[^a-z0-9]+/g, "")).join("|") === variantKey(row) && row.modelYear >= item.yearFrom && (item.yearTo === null || row.modelYear <= item.yearTo));
      if (!variant) {
        const id = `var_${digest(`${variantKey(row)}|${row.modelYear}`).slice(0, 24)}`;
        if (candidate.variants.some((item) => item.id === id)) throw new ConflictException("Yeni varyant kimliği çakıştı; kaydı elle inceleyin.");
        variant = { id, brand: row.brand, series: row.series, label: row.label, yearFrom: row.modelYear, yearTo: row.modelYear, bodyType: row.bodyType,
          fuelType: row.fuelType, transmission: row.transmission, engineSize: row.engineSize, enginePower: row.enginePower, drivetrain: row.drivetrain, equipmentPackage: row.equipmentPackage };
        candidate.variants.push(variant);
        evidence[id] = { sourceUrl: row.sourceUrl, technicalEvidence: row.technicalEvidence, permissionStatus: row.permissionStatus, permissionEvidence: row.permissionEvidence };
      }
      const combinationId = `veh_${digest(`${variant.id}|${row.modelYear}`).slice(0, 24)}`;
      if (candidate.combinations.some((item) => item.id === combinationId)) throw new ConflictException("Yıl kombinasyonu kimliği çakıştı veya yinelenen kayıt algılandı.");
      candidate.combinations.push({ id: combinationId, variantId: variant.id, modelYear: row.modelYear,
        support: { status: "unavailable", datasetRows: null, trainingRows: null, modelFeatureMappingStatus: "not-modeled", modelFeatures: null } });
      evidence[combinationId] = { sourceUrl: row.sourceUrl, technicalEvidence: row.technicalEvidence, permissionStatus: row.permissionStatus, permissionEvidence: row.permissionEvidence };
    }
    candidate.source = { ...source, catalogOperation: "append-only-import-v1", importRecords: evidence };
    const revisionSeed = { ...candidate, catalogRevision: undefined };
    candidate.catalogRevision = `v${candidate.schemaVersion}-${digest(revisionSeed).slice(0, 16)}`;
    this.validatePackage(candidate, active.package, true);
    const packageSha256 = digest(candidate); const sourceSha256 = createHash("sha256").update(bytes).digest("hex");
    const proposal = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('kingsauto.catalog.release'))`;
      const pointer = await tx.catalogActivePointer.findUnique({ where: { id: "active" }, select: { revision: true } });
      if (pointer?.revision !== baseRevision) throw new ConflictException("Aktif katalog proposal kaydı sırasında değişti; yeniden önizleyin.");
      const duplicate = await tx.catalogPackageProposal.findFirst({ where: { baseRevision, catalogRevision: candidate.catalogRevision, status: { not: "rejected" } }, select: { id: true } });
      if (duplicate) throw new ConflictException("Bu katalog aktarımı daha önce proposal olarak kaydedilmiş.");
      const created = await tx.catalogPackageProposal.create({ data: { baseRevision, catalogRevision: candidate.catalogRevision, sourceSha256, packageSha256,
        package: candidate as unknown as Prisma.InputJsonValue, variantCount: candidate.variants.length, combinationCount: candidate.combinations.length, status: "pending_review", createdById: actorId },
        select: { id: true, baseRevision: true, catalogRevision: true, sourceSha256: true, packageSha256: true, variantCount: true, combinationCount: true, status: true, createdById: true, createdAt: true } });
      await tx.auditLog.create({ data: { actorId, action: "catalog.package_proposal.import_uploaded", entityType: "CatalogPackageProposal", entityId: created.id,
        afterJson: { baseRevision, catalogRevision: candidate.catalogRevision, sourceSha256, packageSha256, addedVariants: candidate.variants.length - active.package.variants.length,
          addedCombinations: candidate.combinations.length - active.package.combinations.length, previewFingerprint: previewToken } as Prisma.InputJsonValue, ipAddress: request.ip } });
      return created;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return { ...proposal, excluded: classified.counts, addedVariants: candidate.variants.length - active.package.variants.length, addedCombinations: candidate.combinations.length - active.package.combinations.length };
  }

  async listReleases() {
    const [active, releases] = await Promise.all([
      this.prisma.catalogActivePointer.findUnique({ where: { id: "active" }, select: { revision: true } }),
      this.prisma.catalogRelease.findMany({ orderBy: { createdAt: "desc" }, take: 100, select: { revision: true, baseRevision: true, sha256: true, schemaVersion: true, variantCount: true, combinationCount: true, status: true, createdById: true, createdAt: true, activatedAt: true, activatedById: true } })
    ]);
    return { activeRevision: active?.revision ?? null, releases };
  }

  async listPackageProposals() {
    return this.prisma.catalogPackageProposal.findMany({
      orderBy: { createdAt: "desc" }, take: 100,
      select: {
        id: true, baseRevision: true, catalogRevision: true, sourceSha256: true, packageSha256: true,
        variantCount: true, combinationCount: true, status: true, createdById: true, reviewedById: true,
        createdAt: true, reviewedAt: true,
        createdBy: { select: { firstName: true, lastName: true } },
        reviewedBy: { select: { firstName: true, lastName: true } },
        release: { select: { revision: true, status: true } }
      }
    });
  }

  async getPackageProposalEvidence(id: string) {
    const proposal = await this.prisma.catalogPackageProposal.findUnique({ where: { id }, select: { baseRevision: true, package: true } });
    if (!proposal) throw new NotFoundException("Katalog paket proposal'ı bulunamadı.");
    const pkg = proposal.package as unknown as CatalogPackage;
    const base = await this.prisma.catalogRelease.findUnique({ where: { revision: proposal.baseRevision }, select: { package: true } });
    const known = new Set(base ? ((base.package as unknown as CatalogPackage).combinations ?? []).map((combo) => combo.id) : []);
    const proofs = pkg.source.importRecords as Record<string, Record<string, unknown>> | undefined;
    return pkg.combinations.filter((combo) => !known.has(combo.id) && proofs?.[combo.id]).map((combo) => {
      const variant = pkg.variants.find((item) => item.id === combo.variantId)!; const proof = proofs![combo.id]!;
      return { combinationId: combo.id, brand: variant.brand, model: variant.series, version: variant.label, year: combo.modelYear,
        sourceUrl: proof.sourceUrl, technicalEvidence: proof.technicalEvidence, permissionStatus: proof.permissionStatus,
        permissionEvidence: proof.permissionEvidence, modelFeatureMappingStatus: combo.support.modelFeatureMappingStatus };
    });
  }

  async uploadPackageProposal(actorId: string, baseRevision: string, bytes: Buffer, expectedSourceSha256: string, request: Request) {
    if (!bytes.length || bytes.length > 8 * 1024 * 1024) throw new BadRequestException("Katalog paketi boş veya 8 MiB sınırını aşıyor.");
    if (!/^[a-f0-9]{64}$/.test(expectedSourceSha256)) throw new BadRequestException("Paket SHA-256 biçimi geçersiz.");
    const sourceSha256 = createHash("sha256").update(bytes).digest("hex");
    if (sourceSha256 !== expectedSourceSha256) throw new ConflictException("Yüklenen dosyanın SHA-256 değeri tarayıcı doğrulamasıyla eşleşmiyor.");
    let candidate: CatalogPackage;
    try { candidate = JSON.parse(bytes.toString("utf8")) as CatalogPackage; }
    catch { throw new BadRequestException("Yüklenen dosya geçerli JSON değil."); }
    const active = await this.getActiveCatalog();
    if (baseRevision !== active.catalogRevision) throw new ConflictException("Aktif katalog değişti; paket güncel taban sürüm üzerinden yeniden yüklenmeli.");
    if (candidate.catalogRevision === active.catalogRevision) throw new ConflictException("Yüklenen paket zaten aktif katalog sürümüdür.");
    this.validatePackage(candidate, active.package, true);
    const packageSha256 = digest(candidate);
    const proposal = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('kingsauto.catalog.release'))`;
      const pointer = await tx.catalogActivePointer.findUnique({ where: { id: "active" }, select: { revision: true } });
      if (pointer?.revision !== baseRevision) throw new ConflictException("Aktif katalog yükleme sırasında değişti; paket güncel taban sürümle yeniden gönderilmeli.");
      const duplicate = await tx.catalogPackageProposal.findFirst({
        where: { baseRevision, catalogRevision: candidate.catalogRevision, status: { not: "rejected" } },
        select: { id: true, sourceSha256: true, packageSha256: true }
      });
      if (duplicate) throw new ConflictException(duplicate.sourceSha256 === sourceSha256 && duplicate.packageSha256 === packageSha256
        ? "Bu değiştirilemez paket daha önce proposal olarak sisteme alınmış."
        : "Aynı katalog sürüm kimliği için farklı paket içeriği daha önce teklif edilmiş.");
      const created = await tx.catalogPackageProposal.create({
        data: {
          baseRevision, catalogRevision: candidate.catalogRevision, sourceSha256, packageSha256,
          package: candidate as unknown as Prisma.InputJsonValue,
          variantCount: candidate.variants.length, combinationCount: candidate.combinations.length,
          status: "pending_review", createdById: actorId
        },
        select: { id: true, baseRevision: true, catalogRevision: true, sourceSha256: true, packageSha256: true, variantCount: true, combinationCount: true, status: true, createdById: true, createdAt: true }
      });
      await tx.auditLog.create({ data: {
        actorId, action: "catalog.package_proposal.uploaded", entityType: "CatalogPackageProposal", entityId: created.id,
        afterJson: { baseRevision, catalogRevision: candidate.catalogRevision, sourceSha256, packageSha256, variantCount: candidate.variants.length, combinationCount: candidate.combinations.length } as Prisma.InputJsonValue,
        ipAddress: request.ip
      } });
      return created;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return proposal;
  }

  async reviewPackageProposal(id: string, decision: "approve" | "reject", actorId: string, request: Request) {
    const proposal = await this.prisma.catalogPackageProposal.findUnique({ where: { id } });
    if (!proposal) throw new NotFoundException("Toplu paket proposal'ı bulunamadı.");
    if (proposal.createdById === actorId) throw new ConflictException("Paket onayını, yükleyen kişiden farklı bir OWNER vermelidir.");
    if (proposal.status !== "pending_review") throw new ConflictException("Yalnız inceleme bekleyen paket proposal'ı onaylanabilir veya reddedilebilir.");
    const active = await this.getActiveCatalog();
    if (proposal.baseRevision !== active.catalogRevision) throw new ConflictException("Paketin taban sürümü artık aktif değil; eski paket onaylanamaz.");
    const proposalPackage = proposal.package as unknown as CatalogPackage;
    if (decision === "approve") {
      if (digest(proposalPackage) !== proposal.packageSha256 || proposalPackage.catalogRevision !== proposal.catalogRevision) throw new ConflictException("Onaylı paket içeriğinin SHA-256 veya sürüm kimliği uyuşmuyor.");
      this.validatePackage(proposalPackage, active.package, true);
    }
    const status = decision === "approve" ? "approved_pending_sync" : "rejected";
    const changed = await this.prisma.$transaction(async (tx) => {
      const update = await tx.catalogPackageProposal.updateMany({
        where: { id, status: "pending_review", reviewedById: null, createdById: { not: actorId } },
        data: { status, reviewedById: actorId, reviewedAt: new Date() }
      });
      if (update.count !== 1) throw new ConflictException("Paket proposal'ı eşzamanlı değişti; yenileyip tekrar deneyin.");
      await tx.auditLog.create({ data: {
        actorId, action: `catalog.package_proposal.${decision}`, entityType: "CatalogPackageProposal", entityId: id,
        beforeJson: { status: proposal.status, baseRevision: proposal.baseRevision },
        afterJson: { status, catalogRevision: proposal.catalogRevision, sourceSha256: proposal.sourceSha256, packageSha256: proposal.packageSha256 } as Prisma.InputJsonValue,
        ipAddress: request.ip
      } });
      return update;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    if (changed.count !== 1) throw new ConflictException("Paket proposal'ı eşzamanlı değişti; yenileyip tekrar deneyin.");
    return { id, status, reviewedById: actorId, catalogRevision: proposal.catalogRevision };
  }

  async createCandidateFromPackageProposal(id: string, actorId: string, request: Request) {
    const proposal = await this.prisma.catalogPackageProposal.findUnique({ where: { id } });
    if (!proposal || proposal.status !== "approved_pending_sync") throw new ConflictException("Yalnız farklı OWNER tarafından onaylanmış paket proposal'ından aday oluşturulabilir.");
    const active = await this.getActiveCatalog();
    if (proposal.baseRevision !== active.catalogRevision) throw new ConflictException("Paketin taban sürümü değişti; eski proposal'dan aday oluşturulamaz.");
    const packageValue = proposal.package as unknown as CatalogPackage;
    if (packageValue.catalogRevision !== proposal.catalogRevision || digest(packageValue) !== proposal.packageSha256) throw new ConflictException("Onaylı paket bütünlüğü doğrulanamadı.");
    this.validatePackage(packageValue, active.package, true);
    const existing = await this.prisma.catalogRelease.findUnique({ where: { packageProposalId: id } });
    if (existing) return { revision: existing.revision, sha256: existing.sha256, variantCount: existing.variantCount, combinationCount: existing.combinationCount, status: existing.status };
    const release = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('kingsauto.catalog.release'))`;
      const pointer = await tx.catalogActivePointer.findUnique({ where: { id: "active" }, select: { revision: true } });
      const currentProposal = await tx.catalogPackageProposal.findUnique({ where: { id }, select: { status: true, baseRevision: true, packageSha256: true } });
      if (pointer?.revision !== proposal.baseRevision || currentProposal?.status !== "approved_pending_sync"
        || currentProposal.baseRevision !== proposal.baseRevision || currentProposal.packageSha256 !== proposal.packageSha256) {
        throw new ConflictException("Aktif taban sürüm veya onaylı paket adaya dönüştürülürken değişti.");
      }
      const racedRelease = await tx.catalogRelease.findUnique({ where: { packageProposalId: id } });
      if (racedRelease) return racedRelease;
      const created = await tx.catalogRelease.create({ data: {
        revision: proposal.catalogRevision, baseRevision: proposal.baseRevision, sha256: proposal.packageSha256,
        package: packageValue as unknown as Prisma.InputJsonValue, schemaVersion: packageValue.schemaVersion,
        variantCount: proposal.variantCount, combinationCount: proposal.combinationCount, status: "candidate",
        createdById: actorId, packageProposalId: proposal.id
      } });
      await tx.auditLog.create({ data: {
        actorId, action: "catalog.release.package_candidate_created", entityType: "CatalogRelease", entityId: created.revision,
        beforeJson: { activeRevision: active.catalogRevision },
        afterJson: { revision: created.revision, baseRevision: created.baseRevision, packageProposalId: proposal.id, sourceSha256: proposal.sourceSha256, sha256: created.sha256, variantCount: created.variantCount, combinationCount: created.combinationCount } as Prisma.InputJsonValue,
        ipAddress: request.ip
      } });
      return created;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    this.packageCache.set(release.revision, { package: packageValue, sha256: release.sha256 });
    return { revision: release.revision, sha256: release.sha256, variantCount: release.variantCount, combinationCount: release.combinationCount, status: release.status };
  }

  async createCandidate(actorId: string, request: Request) {
    const active = await this.getActiveCatalog();
    const proposals = await this.prisma.catalogChangeProposal.findMany({ where: { status: "approved_pending_sync", baseRevision: active.catalogRevision }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], include: { reviewedBy: { select: { id: true, firstName: true, lastName: true } } } });
    if (!proposals.length) throw new ConflictException("Aktif sürüme bağlı onaylanmış katalog taslağı bulunamadı.");
    const next = clonePackage(active.package);
    for (const proposal of proposals) {
      const change = proposal.proposedChange as Record<string, unknown>;
      if (proposal.targetKind === "variant") {
        const variant = next.variants.find((item) => item.id === proposal.targetId);
        if (!variant) throw new ConflictException(`Taslak varyantı aday katalogda bulunamadı: ${proposal.targetId}`);
        Object.assign(variant, change);
      } else if (proposal.targetKind === "combination") {
        const combination = next.combinations.find((item) => item.id === proposal.targetId);
        if (!combination || typeof change.modelYear !== "number") throw new ConflictException(`Taslak kombinasyonu aday katalogda bulunamadı: ${proposal.targetId}`);
        const previous = active.package.combinations.find((item) => item.id === proposal.targetId);
        if (previous && previous.modelYear !== change.modelYear && (previous.support.modelFeatureMappingStatus === "mapped" || (previous.support.trainingRows ?? 0) > 0 || (previous.support.datasetRows ?? 0) > 0)) {
          throw new ConflictException("Eğitim desteği bulunan kombinasyonun model yılı doğrulanmış veri yeniden eşleştirilmeden değiştirilemez.");
        }
        combination.modelYear = change.modelYear;
      } else if (proposal.targetKind === "equipment") {
        const split = proposal.targetId.indexOf("|");
        const combinationId = proposal.targetId.slice(0, split);
        const equipmentKey = proposal.targetId.slice(split + 1);
        if (!next.combinations.some((item) => item.id === combinationId) || !equipmentValues.includes(equipmentKey as Equipment) || typeof change.kind !== "string") throw new ConflictException("Donanım taslağı aday kataloğa uygulanamadı.");
        const existing = next.equipmentFitments.findIndex((fitment) => fitment.combinationId === combinationId && fitment.equipmentKey === equipmentKey);
        if (!proposal.reviewedBy) throw new ConflictException("Donanım taslağının yetkili inceleme kaydı eksik.");
        const fitment: CatalogFitment = { combinationId, equipmentKey, kind: change.kind as CatalogFitment["kind"], evidenceReference: proposal.evidenceReference,
          verifiedAt: new Date().toISOString(), verifier: proposal.reviewedBy };
        if (existing >= 0) next.equipmentFitments[existing] = fitment; else next.equipmentFitments.push(fitment);
      } else throw new ConflictException("Desteklenmeyen katalog taslak türü.");
    }
    this.validatePackage(next, active.package);
    const revisionSeed = { ...next, catalogRevision: undefined };
    next.catalogRevision = `v${next.schemaVersion}-${digest(revisionSeed).slice(0, 16)}`;
    const sha256 = digest(next);
    const release = await this.prisma.catalogRelease.create({ data: { revision: next.catalogRevision, baseRevision: active.catalogRevision, sha256, package: next as unknown as Prisma.InputJsonValue,
      schemaVersion: next.schemaVersion, variantCount: next.variants.length, combinationCount: next.combinations.length, status: "candidate", createdById: actorId } });
    this.packageCache.set(release.revision, { package: next, sha256 });
    await this.prisma.auditLog.create({ data: { actorId, action: "catalog.release.candidate_created", entityType: "CatalogRelease", entityId: release.revision,
      afterJson: { revision: release.revision, sha256, variantCount: release.variantCount, combinationCount: release.combinationCount, proposalIds: proposals.map((item) => item.id) } as Prisma.InputJsonValue, ipAddress: request.ip } });
    return { revision: release.revision, sha256, variantCount: release.variantCount, combinationCount: release.combinationCount, proposalCount: proposals.length, status: release.status };
  }

  async publish(revision: string, actorId: string, request: Request) {
    return this.switchRelease(revision, actorId, request, "publish");
  }

  async rollback(revision: string, actorId: string, request: Request) {
    return this.switchRelease(revision, actorId, request, "rollback");
  }

  private async switchRelease(revision: string, actorId: string, request: Request, action: "publish" | "rollback") {
    if (!/^[A-Za-z0-9._-]{1,100}$/.test(revision)) throw new BadRequestException("Katalog sürümü geçersiz.");
    let switched = false;
    let activePreviousRevision: string | null = null;
    try {
      await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('kingsauto.catalog.release'))`;
      const pointer = await tx.catalogActivePointer.findUnique({ where: { id: "active" } });
      const release = await tx.catalogRelease.findUnique({ where: { revision } });
      if (!pointer || !release) throw new ConflictException("Aktif veya hedef katalog sürümü bulunamadı.");
      activePreviousRevision = pointer.revision;
      if (pointer.revision === revision) throw new ConflictException("Hedef katalog zaten aktif.");
      if (action === "publish" && release.status !== "candidate") throw new ConflictException("Yalnız doğrulanmış aday katalog yayınlanabilir.");
      if (action === "publish" && release.baseRevision !== pointer.revision) throw new ConflictException("Aday katalog taban sürümü değişti; güncel aktif sürümden yeni aday üretin.");
      if (action === "publish" && release.packageProposalId) {
        const packageProposal = await tx.catalogPackageProposal.findUnique({ where: { id: release.packageProposalId }, select: { status: true, baseRevision: true, packageSha256: true } });
        if (!packageProposal || packageProposal.status !== "approved_pending_sync" || packageProposal.baseRevision !== pointer.revision || packageProposal.packageSha256 !== release.sha256) {
          throw new ConflictException("Toplu paket proposal onayı, taban sürümü veya özeti aday katalogla uyuşmuyor.");
        }
      }
      if (action === "rollback" && release.status !== "retired") throw new ConflictException("Rollback hedefi daha önce etkinleşmiş, arşivlenmiş bir sürüm olmalı.");
      const packageValue = release.package as unknown as CatalogPackage;
      if (action === "publish" && release.packageProposalId) {
        const baseRelease = release.baseRevision ? await tx.catalogRelease.findUnique({ where: { revision: release.baseRevision } }) : null;
        if (!baseRelease) throw new ConflictException("Eklemeli adayın taban kataloğu bulunamadı; yayın engellendi.");
        this.validatePackage(packageValue, baseRelease.package as unknown as CatalogPackage, true);
      } else this.validatePackage(packageValue);
      if (digest(packageValue) !== release.sha256) throw new ConflictException("Aday katalog SHA-256 doğrulaması başarısız.");
      const staged = await this.stageInMl(packageValue, release.sha256);
      if (staged.catalogRevision !== revision || staged.sha256 !== release.sha256 || staged.status !== "staged") throw new ServiceUnavailableException("ML servisi aday katalog paketini doğrulamadı.");
      const changed = await tx.catalogActivePointer.updateMany({ where: { id: "active", revision: pointer.revision }, data: { revision } });
      if (changed.count !== 1) throw new ConflictException("Aktif katalog işaretçisi eşzamanlı değişti; hiçbir sürüm etkinleştirilmedi.");
      await tx.catalogRelease.update({ where: { revision: pointer.revision }, data: { status: "retired" } });
      await tx.catalogRelease.update({ where: { revision }, data: { status: "active", activatedAt: new Date(), activatedById: actorId } });
      await tx.catalogChangeProposal.updateMany({ where: { baseRevision: pointer.revision, status: "approved_pending_sync" }, data: { status: "published" } });
      if (action === "publish" && release.packageProposalId) {
        const proposalUpdated = await tx.catalogPackageProposal.updateMany({ where: { id: release.packageProposalId, status: "approved_pending_sync" }, data: { status: "published" } });
        if (proposalUpdated.count !== 1) throw new ConflictException("Toplu paket proposal durumu yayın sırasında değişti.");
      }
      await tx.auditLog.create({ data: { actorId, action: `catalog.release.${action}`, entityType: "CatalogRelease", entityId: revision,
        beforeJson: { activeRevision: pointer.revision }, afterJson: { activeRevision: revision, sha256: release.sha256 } as Prisma.InputJsonValue, ipAddress: request.ip } });
      switched = true;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10_000, timeout: 30_000 });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") {
        throw new ConflictException("Başka bir katalog yayın işlemi aynı anda tamamlandı; güncel sürümü yenileyip tekrar deneyin.");
      }
      throw error;
    }
    if (switched) {
      const active = await this.getActiveCatalog();
      try {
        await this.activateInMl(revision, active.sha256);
        this.syncRevision = revision; this.syncStatus = "ready";
      } catch {
        await this.prisma.$transaction(async (tx) => {
          const current = await tx.catalogActivePointer.findUnique({ where: { id: "active" } });
          if (current?.revision !== revision) throw new ConflictException("Rollback kurtarma işaretçisi başka işlemle değişti.");
          if (!activePreviousRevision) throw new ConflictException("Önceki katalog sürümü geri alınamadı.");
          await tx.catalogActivePointer.update({ where: { id: "active" }, data: { revision: activePreviousRevision } });
          await tx.catalogRelease.update({ where: { revision }, data: { status: action === "publish" ? "candidate" : "retired", activatedAt: null, activatedById: null } });
          await tx.catalogRelease.update({ where: { revision: activePreviousRevision }, data: { status: "active" } });
          const failedRelease = await tx.catalogRelease.findUnique({ where: { revision }, select: { packageProposalId: true } });
          if (action === "publish" && failedRelease?.packageProposalId) {
            await tx.catalogPackageProposal.updateMany({ where: { id: failedRelease.packageProposalId, status: "published" }, data: { status: "approved_pending_sync" } });
          }
          await tx.auditLog.create({ data: { actorId, action: "catalog.release.activation_recovered", entityType: "CatalogRelease", entityId: revision,
            afterJson: { activeRevision: activePreviousRevision, rejectedRevision: revision, reason: "ml_activation_failed" }, ipAddress: request.ip } });
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
        if (activePreviousRevision) {
          const previous = await this.prisma.catalogRelease.findUniqueOrThrow({ where: { revision: activePreviousRevision }, select: { sha256: true } });
          try {
            await this.activateInMl(activePreviousRevision, previous.sha256);
            this.syncRevision = activePreviousRevision;
            this.syncStatus = "ready";
          } catch {
            this.syncRevision = null;
            this.syncStatus = "blocked";
          }
        }
        throw new ServiceUnavailableException("ML etkinleştirme başarısız oldu; veritabanı önceki katalog sürümüne geri alındı.");
      }
    }
    return { status: action === "publish" ? "published" : "rolled_back", activeRevision: revision };
  }

  private validatePackage(candidate: CatalogPackage, base?: CatalogPackage, appendOnly = false) {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate) || candidate.schemaVersion !== 1 || !/^v1-[a-f0-9]{16}$/.test(candidate.catalogRevision)
      || !candidate.source || typeof candidate.source !== "object" || Array.isArray(candidate.source)
      || !candidate.supportSnapshot || typeof candidate.supportSnapshot !== "object" || Array.isArray(candidate.supportSnapshot)
      || typeof candidate.supportSnapshot.id !== "string" || !candidate.supportSnapshot.id
      || !Array.isArray(candidate.variants) || !candidate.variants.every((item) => item && typeof item === "object" && !Array.isArray(item))
      || !Array.isArray(candidate.combinations) || !candidate.combinations.every((item) => item && typeof item === "object" && !Array.isArray(item))
      || !Array.isArray(candidate.equipmentFitments) || !candidate.equipmentFitments.every((item) => item && typeof item === "object" && !Array.isArray(item))
      || candidate.variants.length === 0 || candidate.combinations.length === 0) throw new ConflictException("Katalog paket şeması geçersiz.");
    const variants = new Map(candidate.variants.map((item) => [item.id, item]));
    const combinations = new Map(candidate.combinations.map((item) => [item.id, item]));
    if (variants.size !== candidate.variants.length || combinations.size !== candidate.combinations.length) throw new ConflictException("Katalog paketinde yinelenen kimlik var.");
    for (const item of candidate.variants) if (typeof item.id !== "string" || !/^var_[a-f0-9]{24}$/.test(item.id)
      || [item.brand, item.series, item.label, item.bodyType, item.fuelType, item.transmission, item.engineSize, item.enginePower, item.drivetrain, item.equipmentPackage].some((value) => typeof value !== "string" || !value.trim())
      || !Number.isInteger(item.yearFrom) || (item.yearTo !== null && (!Number.isInteger(item.yearTo) || item.yearTo < item.yearFrom))) throw new ConflictException("Katalog varyantının teknik alanları geçersiz veya eksik.");
    for (const item of candidate.combinations) {
      const variant = variants.get(item.variantId);
      if (typeof item.id !== "string" || !/^veh_[a-f0-9]{24}$/.test(item.id) || !variant || !item.support || typeof item.support !== "object" || !Number.isInteger(item.modelYear) || item.modelYear < variant.yearFrom || (variant.yearTo !== null && item.modelYear > variant.yearTo)
        || !["supported", "limited", "sparse", "unavailable", "ambiguous", "not-modeled"].includes(item.support.status)
        || !["mapped", "ambiguous", "not-modeled"].includes(item.support.modelFeatureMappingStatus)) throw new ConflictException(`Katalog teknik eşleşme doğrulaması başarısız: ${item.id}`);
      const mappingEvidence = item.modelFeatureMappingEvidence;
      const metadataDigest = (candidate.supportSnapshot.filesSha256 as Record<string, unknown> | undefined)?.metadata;
      if (mappingEvidence && (candidate.supportSnapshot.mappingPolicy !== "unique-training-feature-range-v1"
        || mappingEvidence.kind !== "unique-training-feature-range-v1" || mappingEvidence.source !== "training-metadata"
        || !/^[a-f0-9]{64}$/.test(mappingEvidence.sourceSha256) || mappingEvidence.sourceSha256 !== metadataDigest
        || !mappingEvidence.metadataLabel.trim() || !Number.isInteger(mappingEvidence.metadataYearFrom) || !Number.isInteger(mappingEvidence.metadataYearTo)
        || !Number.isInteger(mappingEvidence.catalogYearFrom) || !Number.isInteger(mappingEvidence.catalogYearTo)
        || mappingEvidence.catalogYearFrom > item.modelYear || mappingEvidence.catalogYearTo < item.modelYear
        || mappingEvidence.metadataYearFrom > item.modelYear || mappingEvidence.metadataYearTo < item.modelYear
        || mappingEvidence.catalogYearFrom < variant.yearFrom
        || (variant.yearTo !== null && mappingEvidence.catalogYearTo > variant.yearTo)
        || mappingEvidence.optionCount !== 1 || !Number.isInteger(mappingEvidence.trainingRowsInRange) || mappingEvidence.trainingRowsInRange < 1)) {
        throw new ConflictException(`ML özellik eşleme kanıtı geçersiz: ${item.id}`);
      }
      if (base) {
        const old = base.combinations.find((entry) => entry.id === item.id);
        if (!old && !appendOnly) throw new ConflictException("Mevcut katalog kimliği değiştirilemez.");
        if (old && !appendOnly) {
          if (old.support.datasetRows !== item.support.datasetRows || old.support.trainingRows !== item.support.trainingRows) throw new ConflictException("Mevcut katalog eğitim veri sayıları değiştirilemez.");
          const mappingChanged = old.support.modelFeatureMappingStatus !== item.support.modelFeatureMappingStatus
            || canonical(old.support.modelFeatures) !== canonical(item.support.modelFeatures);
          const hasEvidence = typeof item.verifiedVehicleSpecs?.source === "string" && /^https:\/\//.test(item.verifiedVehicleSpecs.source)
            && typeof item.verifiedVehicleSpecs.verifiedAt === "string";
          if (mappingChanged && item.support.modelFeatureMappingStatus === "mapped" && !hasEvidence && !mappingEvidence) throw new ConflictException("Yeni ML teknik eşleşmesi kaynaklı yıl aralığı kanıtı gerektirir.");
        }
      }
      if (item.support.modelFeatureMappingStatus === "mapped") {
        const features = item.support.modelFeatures;
        if (!features || [features.bodyType, features.drivetrain, features.engineCc, features.enginePowerHp].some((value) => value === null || value === "Bilinmiyor")) throw new ConflictException(`ML teknik özellikleri eksik veya belirsiz: ${item.id}`);
      }
      if (item.verifiedVehicleSpecs) {
        const facts = item.verifiedVehicleSpecs;
        if (!/^https:\/\//.test(facts.source) || !facts.verifiedAt || !facts.engineSize || !facts.enginePower || !facts.bodyType || !facts.drivetrain
          || !Number.isFinite(facts.engineCc) || (facts.enginePowerPs !== null && !Number.isFinite(facts.enginePowerPs))
          || (facts.enginePowerHp !== null && !Number.isFinite(facts.enginePowerHp))) throw new ConflictException(`Yıl düzeyindeki teknik kanıt geçersiz: ${item.id}`);
        if (item.support.modelFeatureMappingStatus === "mapped" && item.support.modelFeatures
          && (item.support.modelFeatures.bodyType !== facts.bodyType || item.support.modelFeatures.drivetrain !== facts.drivetrain
            || item.support.modelFeatures.engineCc !== facts.engineCc || item.support.modelFeatures.enginePowerHp !== facts.enginePowerHp)) {
          throw new ConflictException(`ML özellikleri doğrulanmış katalog gerçekleriyle uyuşmuyor: ${item.id}`);
        }
      }
    }
    for (const fitment of candidate.equipmentFitments) if (!combinations.has(fitment.combinationId) || !equipmentValues.includes(fitment.equipmentKey as Equipment)
      || !["standard", "optional", "unavailable"].includes(fitment.kind) || typeof fitment.evidenceReference !== "string" || !fitment.evidenceReference.trim()) throw new ConflictException("Katalog donanım kanıtı geçersiz.");
    if (base && (appendOnly ? candidate.variants.length < base.variants.length || candidate.combinations.length < base.combinations.length : candidate.variants.length !== base.variants.length || candidate.combinations.length !== base.combinations.length
      || [...base.variants].some((item) => !variants.has(item.id)) || [...base.combinations].some((item) => !combinations.has(item.id)))) {
      throw new ConflictException("Aday katalog mevcut kimlikleri korumalı; yeni kayıtlar yalnız eklemeli olarak doğrulanabilir.");
    }
    if (base && appendOnly) {
      if ((candidate.variants.length > base.variants.length || candidate.combinations.length > base.combinations.length)
        && candidate.source.catalogOperation !== "append-only-import-v1") throw new ConflictException("Yeni kayıt paketi eklemeli aktarım işlemi olarak işaretlenmelidir.");
      if (canonical(candidate.supportSnapshot) !== canonical(base.supportSnapshot)) throw new ConflictException("Eklemeli pakette mevcut destek anlık görüntüsü değiştirilemez.");
      for (const old of base.variants) if (canonical(variants.get(old.id)) !== canonical(old)) throw new ConflictException(`Mevcut varyantın içeriği değiştirilemez: ${old.id}`);
      for (const old of base.combinations) if (canonical(combinations.get(old.id)) !== canonical(old)) throw new ConflictException(`Mevcut yıl kombinasyonunun içeriği değiştirilemez: ${old.id}`);
      const fitments = new Set(candidate.equipmentFitments.map((item) => `${item.combinationId}|${item.equipmentKey}|${canonical(item)}`));
      for (const old of base.equipmentFitments) if (!fitments.has(`${old.combinationId}|${old.equipmentKey}|${canonical(old)}`)) throw new ConflictException("Eklemeli paket mevcut donanım kayıtlarını değiştiremez veya silemez.");
      const oldVariants = new Set(base.variants.map((item) => item.id)); const oldCombinations = new Set(base.combinations.map((item) => item.id));
      const evidence = candidate.source.importRecords as Record<string, Record<string, unknown>> | undefined;
      const oldNatural = new Set(base.combinations.map((item) => { const variant = base.variants.find((entry) => entry.id === item.variantId)!; return [variant.brand, variant.series, variant.label, String(item.modelYear)].map(semantic).join("|"); }));
      const addedNatural = new Set<string>();
      for (const item of candidate.combinations.filter((entry) => !oldCombinations.has(entry.id))) {
        const variant = variants.get(item.variantId)!; const natural = [variant.brand, variant.series, variant.label, String(item.modelYear)].map(semantic).join("|");
        if (oldNatural.has(natural) || addedNatural.has(natural)) throw new ConflictException("Yeni kayıt marka/model/yıl/versiyon düzeyinde mevcut veya paket içi mükerrer.");
        addedNatural.add(natural);
      }
      const referencedNewVariants = new Set(candidate.combinations.filter((item) => !oldCombinations.has(item.id)).map((item) => item.variantId));
      for (const item of candidate.variants.filter((entry) => !oldVariants.has(entry.id))) {
        if (!referencedNewVariants.has(item.id)) throw new ConflictException(`Yeni varyantın yıl kombinasyonu bulunamadı: ${item.id}`);
        const proof = evidence?.[item.id];
        if (!proof || proof.permissionStatus !== "verified" || typeof proof.permissionEvidence !== "string" || proof.permissionEvidence.trim().length < 3
          || !validHttps(proof.sourceUrl) || !validHttps(proof.technicalEvidence)) {
          throw new ConflictException(`Yeni varyantta doğrulanmış kullanım izni ve teknik kaynak kanıtı gerekli: ${item.id}`);
        }
      }
      for (const item of candidate.combinations.filter((entry) => !oldCombinations.has(entry.id))) {
        const proof = evidence?.[item.id];
        if (!proof || proof.permissionStatus !== "verified" || typeof proof.permissionEvidence !== "string" || proof.permissionEvidence.trim().length < 3
          || !validHttps(proof.sourceUrl) || !validHttps(proof.technicalEvidence)) {
          throw new ConflictException(`Yeni kombinasyonda doğrulanmış kullanım izni ve teknik kaynak kanıtı gerekli: ${item.id}`);
        }
        if (item.support.modelFeatureMappingStatus !== "not-modeled" || item.support.status !== "unavailable" || item.support.datasetRows !== null || item.support.trainingRows !== null || item.support.modelFeatures !== null) {
          throw new ConflictException(`Doğrulanmış ML eşleşmesi olmayan yeni araç not-modeled olmalıdır: ${item.id}`);
        }
      }
    }
    if (base) {
      const modelFields = ["brand", "series", "label", "bodyType", "fuelType", "transmission", "engineSize", "enginePower", "drivetrain"] as const;
      for (const variant of candidate.variants) {
        const old = base.variants.find((item) => item.id === variant.id);
        if (!old) continue;
        const modelIdentityChanged = modelFields.some((field) => old[field] !== variant[field]);
        const hasTrainingSupport = base.combinations.some((item) => item.variantId === variant.id
          && (item.support.modelFeatureMappingStatus === "mapped" || (item.support.trainingRows ?? 0) > 0 || (item.support.datasetRows ?? 0) > 0));
        if (modelIdentityChanged && hasTrainingSupport) {
          const affected = candidate.combinations.filter((item) => item.variantId === variant.id);
          if (!affected.length || affected.some((item) => !item.verifiedVehicleSpecs?.source || !/^https:\/\//.test(item.verifiedVehicleSpecs.source))) {
            throw new ConflictException("Eğitim desteği bulunan varyant kimliği her model yılı için doğrulanmış kaynak kanıtı gerektirir.");
          }
        }
      }
    }
  }

  private async stageInMl(packageValue: CatalogPackage, sha256: string) {
    return this.postMlCatalog("/api/admin/catalog/stage", { catalogPackage: packageValue, sha256 });
  }

  private async activateInMl(catalogRevision: string, sha256: string) {
    const result = await this.postMlCatalog("/api/admin/catalog/activate", { catalogRevision, sha256 });
    if (result.status !== "active" || result.catalogRevision !== catalogRevision) throw new ServiceUnavailableException("ML servisi katalog sürümünü etkinleştirmedi.");
  }

  private async postMlCatalog(path: string, payload: Record<string, unknown>) {
    const secret = process.env.MODEL_APPROVAL_SECRET ?? "";
    if (Buffer.byteLength(secret) < 32) throw new ServiceUnavailableException("Katalog yayınlama için imzalı ML bağlantı anahtarı yüklenmemiş.");
    const body = JSON.stringify(payload);
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const nonce = randomBytes(18).toString("base64url");
    const bodyHash = createHash("sha256").update(body).digest("hex");
    const signature = createHmac("sha256", secret).update(`POST\n${path}\n${timestamp}\n${nonce}\n${bodyHash}`).digest("hex");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const response = await fetch(`${(process.env.ML_SERVICE_URL ?? "http://127.0.0.1:8000").replace(/\/$/, "")}${path}`, { method: "POST", cache: "no-store", signal: controller.signal,
        headers: { "Content-Type": "application/json", "X-KA-Timestamp": timestamp, "X-KA-Nonce": nonce, "X-KA-Signature": signature }, body });
      const result = await response.json().catch(() => ({})) as Record<string, unknown>;
      if (!response.ok) throw new ServiceUnavailableException(typeof result.error === "string" ? result.error : "ML kataloğu staging işlemini reddetti.");
      return result as { status: string; catalogRevision: string; sha256: string };
    } catch (error) {
      if (error instanceof ServiceUnavailableException) throw error;
      throw new ServiceUnavailableException("ML kataloğu staging servisine erişilemiyor; aktif katalog değiştirilmedi.");
    } finally { clearTimeout(timer); }
  }

  async validateSelection(vehicle: DirectValuationInput["vehicle"]) {
    const active = await this.getActiveCatalog();
    if (vehicle.catalogRevision !== active.catalogRevision) throw new ConflictException("Katalog sürümü değişmiş; güncel araç kataloğunu seçerek yeniden deneyin.");
    const combination = active.package.combinations.find((item) => item.id === vehicle.catalogCombinationId);
    const variant = combination && active.package.variants.find((item) => item.id === combination.variantId);
    if (!combination || !variant) throw new ConflictException("Araç kombinasyonu aktif katalog sürümünde bulunamadı.");
    const verified = combination.verifiedVehicleSpecs;
    const matches = combination.modelYear === vehicle.modelYear && variant.brand === vehicle.brand && variant.series === vehicle.model && variant.label === vehicle.trimPackage
      && (verified?.bodyType ?? variant.bodyType) === vehicle.bodyType && variant.fuelType === vehicle.fuelType && variant.transmission === vehicle.transmission
      && (verified?.engineSize ?? variant.engineSize) === vehicle.engineSize && (verified?.enginePower ?? variant.enginePower) === vehicle.enginePower && (verified?.drivetrain ?? variant.drivetrain) === vehicle.drivetrain;
    if (!matches) throw new BadRequestException("Seçilen katalog kimliği ile araç alanları uyuşmuyor.");
    const features = combination.support.modelFeatures;
    const trustworthyMapping = combination.support.modelFeatureMappingStatus === "mapped" && features !== null
      && [features.bodyType, features.drivetrain, features.engineCc, features.enginePowerHp].every((value) => value !== null && value !== "Bilinmiyor");
    return { id: combination.id, catalogRevision: active.catalogRevision, supportSnapshotId: active.package.supportSnapshot.id, supportStatus: combination.support.status,
      datasetRows: combination.support.datasetRows, trainingRows: combination.support.trainingRows, modelFeatureMappingStatus: combination.support.modelFeatureMappingStatus,
      manualReviewRequired: !trustworthyMapping };
  }

  async inspectEquipmentFitments(combinationId: string, keys: Equipment[], expectedRevision: string) {
    const active = await this.getActiveCatalog();
    if (active.catalogRevision !== expectedRevision) throw new ConflictException("Katalog sürümü değerleme sırasında değişti; isteği güncel katalogla tekrarlayın.");
    const map = new Map(active.package.equipmentFitments.filter((item) => item.combinationId === combinationId).map((item) => [item.equipmentKey, item]));
    return keys.map((key) => {
      const row = map.get(key);
      if (!row?.evidenceReference.trim()) return { key, fitment: "unverified" as const };
      return { key, fitment: row.kind };
    });
  }
}
