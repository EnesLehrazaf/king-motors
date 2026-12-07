import { ConflictException, Injectable } from "@nestjs/common";
import { MarketDataSourceType, Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { marketCoverage, marketSummary, markListingSourceVerified, previewMarketDataBatch, syncMarketDataBatch } from "./market-data.repository";
import { comparableMarketAnalysis } from "./comparables.repository";
import { parseProviderContent, type MarketDataProviderKind } from "./market-data.providers";
import type { ComparablesRequest } from "./comparables-engine";

@Injectable()
export class MarketDataService {
  constructor(private readonly prisma: PrismaService) {}

  summary(combinationId: string) {
    return marketSummary(this.prisma, combinationId);
  }

  coverage() {
    return marketCoverage(this.prisma);
  }

  recentImports() {
    return this.prisma.marketImportRun.findMany({ orderBy: { startedAt: "desc" }, take: 100, select: { id: true, providerKey: true, inputSha256: true, status: true, receivedCount: true, acceptedCount: true, rejectedCount: true, errorMessage: true, startedAt: true, completedAt: true, report: true } });
  }

  async registerSource(input: { key: string; displayName: string; kind: MarketDataSourceType; termsReference?: string; accessApproved: boolean; approvalEvidence?: string }, actorId: string, ipAddress?: string) {
    const prior = await this.prisma.marketDataSource.findUnique({ where: { key: input.key }, select: { id: true, kind: true, accessApproved: true, termsReference: true, metadata: true } });
    if (prior && prior.kind !== input.kind) throw new ConflictException("Kaynağın türü sonradan değiştirilemez.");
    if (input.accessApproved && (!input.termsReference?.trim() || !input.approvalEvidence?.trim())) {
      throw new ConflictException("Kullanım yetkisini onaylamak için lisans/koşul referansı ve kanıt zorunludur.");
    }
    return this.prisma.$transaction(async (tx) => {
      const source = await tx.marketDataSource.upsert({
        where: { key: input.key },
        create: { key: input.key, displayName: input.displayName, kind: input.kind, termsReference: input.termsReference?.trim() || null, accessApproved: input.accessApproved, metadata: input.approvalEvidence ? { accessApprovalEvidence: input.approvalEvidence.trim() } : Prisma.JsonNull },
        update: {
          displayName: input.displayName,
          termsReference: input.termsReference?.trim() || null,
          accessApproved: input.accessApproved,
          // Do not erase an existing evidence record when editing unrelated source details.
          ...(input.approvalEvidence ? { metadata: { accessApprovalEvidence: input.approvalEvidence.trim() } } : {})
        }
      });
      await tx.auditLog.create({ data: { actorId, action: prior ? "market-data.source.updated" : "market-data.source.registered", entityType: "MarketDataSource", entityId: source.id, beforeJson: prior ? { accessApproved: prior.accessApproved } : undefined, afterJson: { key: source.key, kind: source.kind, accessApproved: source.accessApproved, termsReference: source.termsReference }, ipAddress } });
      return { key: source.key, displayName: source.displayName, kind: source.kind, accessApproved: source.accessApproved, termsReference: source.termsReference };
    });
  }

  async previewImport(input: { providerKey: string; format: "CSV" | "JSON"; content: string }) {
    const source = await this.prisma.marketDataSource.findUnique({ where: { key: input.providerKey }, select: { kind: true } });
    if (!source) throw new ConflictException("Önce kayıtlı bir piyasa kaynağı seçin.");
    const batch = parseProviderContent(input.content, input.format, source.kind as MarketDataProviderKind, input.providerKey);
    return previewMarketDataBatch(this.prisma, batch);
  }

  async importBatch(input: { providerKey: string; format: "CSV" | "JSON"; content: string; confirmedSha256: string }, actorId: string, ipAddress?: string) {
    const preview = await this.previewImport(input);
    if (preview.inputSha256 !== input.confirmedSha256) throw new ConflictException("Önizleme verisi değişmiş; dosyayı yeniden doğrulayın.");
    if (!preview.accepted) throw new ConflictException("Geçerli ve kanonik eşleşen kayıt bulunmadığı için aktarım yapılmadı.");
    const source = await this.prisma.marketDataSource.findUniqueOrThrow({ where: { key: input.providerKey }, select: { kind: true, displayName: true, termsReference: true } });
    const parsed = parseProviderContent(input.content, input.format, source.kind as MarketDataProviderKind, input.providerKey);
    const filtered = { ...parsed, records: preview.acceptedRecordIndexes.map((index) => parsed.records[index]!) };
    const report = await syncMarketDataBatch(this.prisma, filtered, {
      termsReference: source.termsReference ?? undefined,
      sourceDisplayName: source.displayName,
      receivedCount: preview.received,
      priorRejected: preview.rejectionReasons
    });
    await this.prisma.auditLog.create({ data: { actorId, action: "market-data.import.completed", entityType: "MarketImportRun", entityId: report.importRunId, afterJson: { providerKey: input.providerKey, inputSha256: report.inputSha256, accepted: report.accepted, rejected: report.rejected }, ipAddress } });
    return report;
  }

  comparables(input: ComparablesRequest) {
    return comparableMarketAnalysis(this.prisma, input);
  }

  verifyListing(listingId: string, reviewerId: string, evidence: string, ipAddress?: string) {
    return this.prisma.$transaction(async (transaction) => {
      const verified = await markListingSourceVerified(transaction, listingId, reviewerId, evidence);
      await transaction.auditLog.create({
        data: {
          actorId: reviewerId,
          action: "market-data.listing-source-verified",
          entityType: "MarketListing",
          entityId: listingId,
          afterJson: { validationState: "source_verified", evidenceReference: evidence.trim().slice(0, 256) },
          ipAddress
        }
      });
      return verified;
    });
  }
}
