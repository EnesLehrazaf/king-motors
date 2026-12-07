import {
  MarketDataSourceType,
  MarketImportState,
  MarketListingState,
  MarketValidationState,
  Prisma,
  PrismaClient
} from "@prisma/client";
import type { MarketRecord, ProviderBatch } from "./market-data.providers";

const sourceKinds: Record<ProviderBatch["kind"], MarketDataSourceType> = {
  CSV: MarketDataSourceType.CSV,
  JSON: MarketDataSourceType.JSON,
  AUTHORIZED_API: MarketDataSourceType.AUTHORIZED_API,
  INTERNAL_SALES: MarketDataSourceType.INTERNAL_SALES,
  MANUAL: MarketDataSourceType.MANUAL
};
const listingStates = new Set(Object.values(MarketListingState));

function nullableDate(value: unknown, field: string): Date | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = new Date(String(value));
  if (Number.isNaN(parsed.getTime())) throw new Error(`${field} is not a valid ISO date/time`);
  return parsed;
}

function requiredDate(value: unknown, field: string): Date {
  const parsed = nullableDate(value, field);
  if (!parsed) throw new Error(`${field} is required`);
  return parsed;
}

function finiteNumber(value: unknown, field: string, minimum = 0): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed < minimum) throw new Error(`${field} must be a finite number >= ${minimum}`);
  return parsed;
}

function jsonValue(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) => left.localeCompare(right));
    return `{${entries.map(([key, nested]) => `${JSON.stringify(key)}:${stableJson(nested)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function validateRecord(record: MarketRecord, sourceKey: string) {
  if (record.source !== sourceKey) throw new Error("record source must match the configured provider key");
  const listingId = String(record.listing_id ?? "").trim();
  const combinationId = String(record.catalog_combination_id ?? "").trim();
  const currency = String(record.currency ?? "").trim();
  if (!listingId || !combinationId) throw new Error("listing_id and canonical catalog combination are required");
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error("currency must be explicit ISO-style uppercase code");
  const mileage = finiteNumber(record.mileage, "mileage");
  if (!Number.isInteger(mileage) || mileage > 1_500_000) throw new Error("mileage is outside the supported range");
  const askingPrice = finiteNumber(record.asking_price, "asking_price", 0.01);
  const salePrice = record.sale_price === null || record.sale_price === undefined || record.sale_price === ""
    ? null
    : finiteNumber(record.sale_price, "sale_price", 0.01);
  const saleDate = nullableDate(record.sale_date, "sale_date");
  if ((salePrice === null) !== (saleDate === null)) throw new Error("sale_price and sale_date must both be present or both be null");
  const listingDate = nullableDate(record.listing_date, "listing_date");
  const collectedAt = requiredDate(record.collected_at, "collected_at");
  const lastUpdatedAt = nullableDate(record.updated_at, "updated_at");
  if (saleDate && saleDate > collectedAt) throw new Error("sale_date cannot be later than collected_at");
  const tramer = record.tramer_amount === null || record.tramer_amount === undefined || record.tramer_amount === ""
    ? null
    : finiteNumber(record.tramer_amount, "tramer_amount");
  if (tramer !== null && tramer > 2_000_000) throw new Error("tramer_amount is outside the supported range");
  const listingState = String(record.listing_status ?? "unknown") as MarketListingState;
  if (!listingStates.has(listingState)) throw new Error("listing_status is invalid");
  if (!record.damage || typeof record.damage !== "object" || Array.isArray(record.damage)) throw new Error("damage must be an object");
  if (!Array.isArray(record.equipment) || !record.equipment.every((item) => typeof item === "string")) throw new Error("equipment must be a string array");
  if (!Array.isArray(record.price_history)) throw new Error("price_history must be an array");

  return {
    sourceListingId: listingId,
    canonicalCombinationId: combinationId,
    listingDate,
    collectedAt,
    lastUpdatedAt,
    listingState,
    currency,
    askingPrice: askingPrice.toFixed(2),
    realizedSalePrice: salePrice === null ? null : salePrice.toFixed(2),
    realizedSaleAt: saleDate,
    mileage,
    city: record.city ? String(record.city).trim() : null,
    tramerAmount: tramer === null ? null : tramer.toFixed(2),
    heavyDamageRecord: typeof (record.damage as Record<string, unknown>).heavy_damage_record === "boolean"
      ? (record.damage as Record<string, boolean>).heavy_damage_record
      : null,
    damageParts: jsonValue((record.damage as Record<string, unknown>).parts ?? {}),
    equipment: jsonValue(record.equipment),
    priceHistory: record.price_history.map((snapshot) => {
      if (!snapshot || typeof snapshot !== "object") throw new Error("price_history item must be an object");
      const point = snapshot as Record<string, unknown>;
      const pointAsking = finiteNumber(point.asking_price, "price_history.asking_price", 0.01);
      const pointSale = point.sale_price === null || point.sale_price === undefined || point.sale_price === ""
        ? null
        : finiteNumber(point.sale_price, "price_history.sale_price", 0.01);
      return {
        observedAt: requiredDate(point.observed_at, "price_history.observed_at"),
        askingPrice: pointAsking.toFixed(2),
        realizedSalePrice: pointSale === null ? null : pointSale.toFixed(2)
      };
    })
  };
}

export async function previewMarketDataBatch(prisma: PrismaClient, batch: ProviderBatch) {
  const source = await prisma.marketDataSource.findUnique({ where: { key: batch.providerKey }, select: { id: true, kind: true, accessApproved: true } });
  if (!source) throw new Error("Piyasa kaynağı önce tanımlanmalıdır.");
  if (source.kind !== sourceKinds[batch.kind]) throw new Error("Aktarım türü kayıtlı sağlayıcı türüyle eşleşmiyor.");
  if (!source.accessApproved) throw new Error("Kaynağın lisans ve kullanım yetkisi OWNER tarafından doğrulanmalı.");
  if (batch.kind === "AUTHORIZED_API") throw new Error("Yetkili API verisi yerel dosya aktarımıyla alınamaz.");
  const ids = batch.records.map((record) => String(record.listing_id ?? "").trim()).filter(Boolean);
  const counts = new Map<string, number>();
  for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1);
  const duplicates = new Set([...counts].filter(([, count]) => count > 1).map(([id]) => id));
  const combinationIds = [...new Set(batch.records.map((record) => String(record.catalog_combination_id ?? "")))];
  const existingIds = new Set((await prisma.marketListing.findMany({
    where: { sourceId: source.id, sourceListingId: { in: ids } }, select: { sourceListingId: true }
  })).map((record) => record.sourceListingId));
  const knownCombinations = new Set((await prisma.vehicleCatalogCombination.findMany({ where: { id: { in: combinationIds } }, select: { id: true } })).map((row) => row.id));
  const acceptedRecordIndexes: number[] = [];
  const rejectionReasons: Array<{ row: number; reason: string }> = [];
  let reimportCount = 0;
  const preview = batch.records.slice(0, 20).map((record, index) => {
    const listingId = String(record.listing_id ?? "").trim();
    try {
      const data = validateRecord(record, batch.providerKey);
      if (duplicates.has(data.sourceListingId)) throw new Error("Aynı ilan kimliği dosyada birden fazla kez bulunuyor.");
      if (!knownCombinations.has(data.canonicalCombinationId)) throw new Error("Kanonik araç kombinasyonu PostgreSQL kataloğunda yok.");
      acceptedRecordIndexes.push(index);
      if (existingIds.has(data.sourceListingId)) reimportCount += 1;
      return { row: index + 1, listingId, canonicalCombinationId: data.canonicalCombinationId, priceType: data.realizedSalePrice ? "realized_sale" : "asking", status: existingIds.has(data.sourceListingId) ? "update" : "new" };
    } catch (error) {
      rejectionReasons.push({ row: index + 1, reason: error instanceof Error ? error.message : "Kayıt geçersiz" });
      return { row: index + 1, listingId, status: "rejected" };
    }
  });
  for (let index = 20; index < batch.records.length; index += 1) {
    const record = batch.records[index]!;
    try {
      const data = validateRecord(record, batch.providerKey);
      if (duplicates.has(data.sourceListingId)) throw new Error("Aynı ilan kimliği dosyada birden fazla kez bulunuyor.");
      if (!knownCombinations.has(data.canonicalCombinationId)) throw new Error("Kanonik araç kombinasyonu PostgreSQL kataloğunda yok.");
      acceptedRecordIndexes.push(index);
      if (existingIds.has(data.sourceListingId)) reimportCount += 1;
    } catch (error) {
      rejectionReasons.push({ row: index + 1, reason: error instanceof Error ? error.message : "Kayıt geçersiz" });
    }
  }
  return {
    providerKey: batch.providerKey, kind: batch.kind, inputSha256: batch.inputSha256,
    received: batch.records.length, accepted: acceptedRecordIndexes.length,
    rejected: rejectionReasons.length, duplicatesInFile: [...duplicates].length,
    existingListingsToUpdate: reimportCount, rejectionReasons,
    omittedRejectionReasons: Math.max(0, rejectionReasons.length - 500), acceptedRecordIndexes, preview
  };
}

export async function syncMarketDataBatch(
  prisma: PrismaClient,
  batch: ProviderBatch,
  options: { termsReference?: string; sourceDisplayName?: string; runId?: string; receivedCount?: number; priorRejected?: Array<{ row: number; reason: string }> } = {}
) {
  const displayName = options.sourceDisplayName?.trim() || batch.providerKey;
  const isAuthorizedApi = batch.kind === "AUTHORIZED_API";
  if (isAuthorizedApi && (!options.termsReference?.trim())) throw new Error("Authorized API records require a saved contract reference");
  if (!batch.providerKey.trim()) throw new Error("providerKey is required");

  const priorSource = await prisma.marketDataSource.findUnique({ where: { key: batch.providerKey } });
  if (priorSource && priorSource.kind !== sourceKinds[batch.kind]) {
    throw new Error("Provider kind cannot change for an existing market data source key");
  }
  const source = await prisma.marketDataSource.upsert({
    where: { key: batch.providerKey },
    create: {
      key: batch.providerKey,
      displayName,
      kind: sourceKinds[batch.kind],
      termsReference: options.termsReference?.trim() || null,
      accessApproved: isAuthorizedApi && Boolean(options.termsReference?.trim())
    },
    update: {
      displayName,
      ...(options.termsReference?.trim() ? { termsReference: options.termsReference.trim() } : {}),
      ...(isAuthorizedApi ? { accessApproved: true } : {})
    }
  });
  const run = options.runId
    ? await prisma.marketImportRun.update({
        where: { id: options.runId },
        data: {
          sourceId: source.id,
          inputSha256: batch.inputSha256,
          receivedCount: options.receivedCount ?? batch.records.length
        }
      })
    : await prisma.marketImportRun.create({
        data: {
      providerKey: batch.providerKey,
      sourceId: source.id,
      inputSha256: batch.inputSha256,
          receivedCount: options.receivedCount ?? batch.records.length
        }
      });

  try {
    const rejected: Array<{ row: number; reason: string }> = [];
    let accepted = 0;
    let inserted = 0;
    let updated = 0;
    let staleSnapshotsIgnored = 0;
    let historyPoints = 0;
    await prisma.$transaction(async (transaction) => {
      const combinationIds = [...new Set(batch.records.map((record) => String(record.catalog_combination_id ?? "")))];
      const combinations = await transaction.vehicleCatalogCombination.findMany({ where: { id: { in: combinationIds } }, select: { id: true } });
      const knownCombinations = new Set(combinations.map((row) => row.id));
      for (const [index, raw] of batch.records.entries()) {
        try {
          const data = validateRecord(raw, batch.providerKey);
          if (!knownCombinations.has(data.canonicalCombinationId)) throw new Error("canonical combination is not present in PostgreSQL catalog");
          const old = await transaction.marketListing.findUnique({
            where: { sourceId_sourceListingId: { sourceId: source.id, sourceListingId: data.sourceListingId } },
            select: {
              id: true,
              collectedAt: true,
              validationState: true,
              canonicalCombinationId: true,
              listingDate: true,
              lastUpdatedAt: true,
              listingState: true,
              currency: true,
              askingPrice: true,
              realizedSalePrice: true,
              realizedSaleAt: true,
              mileage: true,
              city: true,
              tramerAmount: true,
              heavyDamageRecord: true,
              damageParts: true,
              equipment: true
            }
          });
          const ignoreStaleSnapshot = Boolean(old && data.collectedAt < old.collectedAt);
          const contentChanged = Boolean(old && (
            old.canonicalCombinationId !== data.canonicalCombinationId ||
            old.listingDate?.getTime() !== data.listingDate?.getTime() ||
            old.lastUpdatedAt?.getTime() !== data.lastUpdatedAt?.getTime() ||
            old.listingState !== data.listingState ||
            old.currency !== data.currency ||
            old.askingPrice.toString() !== data.askingPrice ||
            old.realizedSalePrice?.toString() !== data.realizedSalePrice ||
            old.realizedSaleAt?.getTime() !== data.realizedSaleAt?.getTime() ||
            old.mileage !== data.mileage ||
            old.city !== data.city ||
            old.tramerAmount?.toString() !== data.tramerAmount ||
            old.heavyDamageRecord !== data.heavyDamageRecord ||
            stableJson(old.damageParts) !== stableJson(data.damageParts) ||
            stableJson(old.equipment) !== stableJson(data.equipment)
          ));
          const needsRevalidation = Boolean(old && !ignoreStaleSnapshot &&
            (contentChanged || data.collectedAt > old.collectedAt) &&
            old.validationState !== MarketValidationState.pending);
          const listing = ignoreStaleSnapshot
            ? await transaction.marketListing.findUniqueOrThrow({
                where: { id: old!.id },
                select: { id: true }
              })
            : await transaction.marketListing.upsert({
            where: { sourceId_sourceListingId: { sourceId: source.id, sourceListingId: data.sourceListingId } },
            create: {
              sourceId: source.id,
              sourceListingId: data.sourceListingId,
              canonicalCombinationId: data.canonicalCombinationId,
              listingDate: data.listingDate,
              collectedAt: data.collectedAt,
              lastUpdatedAt: data.lastUpdatedAt,
              lastSeenAt: data.collectedAt,
              listingState: data.listingState,
              currency: data.currency,
              askingPrice: data.askingPrice,
              realizedSalePrice: data.realizedSalePrice,
              realizedSaleAt: data.realizedSaleAt,
              mileage: data.mileage,
              city: data.city,
              tramerAmount: data.tramerAmount,
              heavyDamageRecord: data.heavyDamageRecord,
              damageParts: data.damageParts,
              equipment: data.equipment,
              reliabilitySnapshot: source.reliabilityScore
            },
            update: {
              canonicalCombinationId: data.canonicalCombinationId,
              listingDate: data.listingDate,
              collectedAt: data.collectedAt,
              lastUpdatedAt: data.lastUpdatedAt,
              lastSeenAt: data.collectedAt,
              listingState: data.listingState,
              currency: data.currency,
              askingPrice: data.askingPrice,
              realizedSalePrice: data.realizedSalePrice,
              realizedSaleAt: data.realizedSaleAt,
              mileage: data.mileage,
              city: data.city,
              tramerAmount: data.tramerAmount,
              heavyDamageRecord: data.heavyDamageRecord,
              damageParts: data.damageParts,
              equipment: data.equipment,
                reliabilitySnapshot: source.reliabilityScore,
                ...(needsRevalidation ? {
                  validationState: MarketValidationState.pending,
                  validationEvidence: null,
                  verifiedById: null,
                  verifiedAt: null
                } : {})
            }
          });
          for (const point of data.priceHistory) {
            await transaction.marketPriceObservation.upsert({
              where: { listingId_observedAt: { listingId: listing.id, observedAt: point.observedAt } },
              create: { listingId: listing.id, ...point },
              update: { askingPrice: point.askingPrice, realizedSalePrice: point.realizedSalePrice }
            });
            historyPoints += 1;
          }
          accepted += 1;
          if (ignoreStaleSnapshot) staleSnapshotsIgnored += 1;
          else if (old) updated += 1;
          else inserted += 1;
        } catch (error) {
          rejected.push({ row: index + 1, reason: error instanceof Error ? error.message : "invalid record" });
        }
      }
      if (!accepted) throw new Error("No valid canonical market records were accepted");
    }, { maxWait: 10_000, timeout: 120_000 });

    const rejectionReasons = [...(options.priorRejected ?? []), ...rejected];
    const rejectedCount = rejectionReasons.length;
    const report = {
      providerKey: batch.providerKey,
      inputSha256: batch.inputSha256,
      received: options.receivedCount ?? batch.records.length,
      accepted,
      inserted,
      updated,
      staleSnapshotsIgnored,
      rejected: rejectedCount,
      historyPoints,
      rejectionReasons: rejectionReasons.slice(0, 500),
      omittedRejectionReasons: Math.max(0, rejectedCount - 500)
    };
    await prisma.marketImportRun.update({
      where: { id: run.id },
      data: {
        status: rejectedCount ? MarketImportState.partial : MarketImportState.succeeded,
        acceptedCount: accepted,
        rejectedCount,
        report: jsonValue(report),
        completedAt: new Date()
      }
    });
    return { importRunId: run.id, status: rejectedCount ? "partial" : "succeeded", ...report };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Market data sync failed";
    await prisma.marketImportRun.update({
      where: { id: run.id },
      data: {
        status: MarketImportState.failed,
        rejectedCount: batch.records.length,
        errorMessage: message.slice(0, 1000),
        report: jsonValue({ providerKey: batch.providerKey, inputSha256: batch.inputSha256, received: batch.records.length }),
        completedAt: new Date()
      }
    });
    throw error;
  }
}

export async function recordFailedMarketImport(
  prisma: PrismaClient,
  values: { providerKey: string; inputSha256: string | null; receivedCount: number; errorMessage: string; report?: unknown; runId?: string }
) {
  const reportValue = jsonValue(values.report ?? { error: values.errorMessage.slice(0, 1000) });
  const finishedAt = new Date();
  if (values.runId) {
    return prisma.marketImportRun.update({
      where: { id: values.runId },
      data: {
        status: MarketImportState.failed,
        receivedCount: values.receivedCount,
        rejectedCount: values.receivedCount,
        errorMessage: values.errorMessage.slice(0, 1000),
        report: reportValue,
        completedAt: finishedAt
      }
    });
  }
  return prisma.marketImportRun.create({
    data: {
      providerKey: values.providerKey,
      inputSha256: values.inputSha256,
      receivedCount: values.receivedCount,
      rejectedCount: values.receivedCount,
      status: MarketImportState.failed,
      errorMessage: values.errorMessage.slice(0, 1000),
      report: reportValue,
      completedAt: finishedAt
    }
  });
}

export async function markListingSourceVerified(
  prisma: PrismaClient | Prisma.TransactionClient,
  listingId: string,
  reviewerId: string,
  evidence: string
) {
  const normalizedEvidence = evidence.trim();
  if (!normalizedEvidence || normalizedEvidence.length > 2048) throw new Error("Verification evidence is required and must be <= 2048 characters");
  const listing = await prisma.marketListing.findUnique({ where: { id: listingId }, select: { id: true, validationState: true } });
  if (!listing) throw new Error("Market listing not found");
  if (listing.validationState !== MarketValidationState.pending) throw new Error("Only pending market listings can be verified");
  return prisma.marketListing.update({
    where: { id: listingId },
    data: {
      validationState: MarketValidationState.source_verified,
      validationEvidence: normalizedEvidence,
      verifiedById: reviewerId,
      verifiedAt: new Date()
    },
    select: { id: true, validationState: true, verifiedById: true, verifiedAt: true }
  });
}

export async function marketSummary(prisma: PrismaClient, combinationId: string, now = new Date()) {
  const combination = await prisma.vehicleCatalogCombination.findUnique({ where: { id: combinationId }, select: { id: true } });
  if (!combination) return null;
  const freshAfter = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const candidates = await prisma.marketListing.findMany({
    where: {
      canonicalCombinationId: combinationId,
      listingState: MarketListingState.active,
      validationState: MarketValidationState.source_verified,
      currency: "TRY",
      lastSeenAt: { gte: freshAfter }
    },
    select: {
      askingPrice: true,
      realizedSalePrice: true,
      mileage: true,
      city: true,
      heavyDamageRecord: true,
      damageParts: true,
      tramerAmount: true,
      lastSeenAt: true,
      verifiedAt: true
    }
  });
  const salesAfter = new Date(now.getTime() - 180 * 24 * 60 * 60 * 1000);
  const saleCandidates = await prisma.marketListing.findMany({
    where: {
      canonicalCombinationId: combinationId,
      listingState: MarketListingState.sold,
      validationState: MarketValidationState.source_verified,
      currency: "TRY",
      realizedSalePrice: { not: null },
      realizedSaleAt: { gte: salesAfter }
    },
    select: { realizedSalePrice: true }
  });
  const staleActiveCount = await prisma.marketListing.count({
    where: {
      canonicalCombinationId: combinationId,
      listingState: MarketListingState.active,
      validationState: MarketValidationState.source_verified,
      lastSeenAt: { lt: freshAfter }
    }
  });
  const values = candidates.map((row) => Number(row.askingPrice)).sort((a, b) => a - b);
  const realizedValues = saleCandidates.map((row) => Number(row.realizedSalePrice)).sort((a, b) => a - b);
  const enoughForAggregates = values.length >= 5;
  const distribution = (sorted: number[]) => {
    const percentile = (fraction: number) => sorted.length ? sorted[Math.floor((sorted.length - 1) * fraction)] : null;
    return sorted.length >= 5 ? {
      min: sorted[0],
      max: sorted[sorted.length - 1],
      median: (sorted[Math.floor((sorted.length - 1) / 2)]! + sorted[Math.ceil((sorted.length - 1) / 2)]!) / 2,
      p10: percentile(0.1),
      p25: percentile(0.25),
      p75: percentile(0.75),
      p90: percentile(0.9)
    } : null;
  };
  const counts = <T extends string | boolean | null>(items: T[]) => Object.fromEntries(
    [...items.reduce((map, value) => map.set(String(value ?? "unknown"), (map.get(String(value ?? "unknown")) ?? 0) + 1), new Map<string, number>())].sort(([a], [b]) => a.localeCompare(b))
  );
  const newest = candidates.reduce<Date | null>((value, row) => !value || row.lastSeenAt > value ? row.lastSeenAt : value, null);
  return {
    canonicalCombinationId: combinationId,
    asOf: now.toISOString(),
    dataAgeDays: newest ? Math.floor((now.getTime() - newest.getTime()) / 86_400_000) : null,
    freshVerifiedListingCount: candidates.length,
    staleVerifiedActiveListingCount: staleActiveCount,
    minimumSampleSizeForPriceStatistics: 5,
    priceStatisticsStatus: candidates.length === 0 ? "no_verified_fresh_data" : enoughForAggregates ? "available" : "insufficient_sample",
    askingPrice: enoughForAggregates ? { ...distribution(values), currency: "TRY" } : null,
    realizedSalePrice: realizedValues.length >= 5 ? { ...distribution(realizedValues), currency: "TRY" } : null,
    realizedSaleSampleCount: realizedValues.length,
    realizedSaleWindowDays: 180,
    mileageKm: candidates.length ? {
      min: Math.min(...candidates.map((row) => row.mileage)),
      max: Math.max(...candidates.map((row) => row.mileage)),
      median: (() => {
        const mileage = candidates.map((row) => row.mileage).sort((a, b) => a - b);
        return (mileage[Math.floor((mileage.length - 1) / 2)]! + mileage[Math.ceil((mileage.length - 1) / 2)]!) / 2;
      })(),
      p10: (() => { const mileage = candidates.map((row) => row.mileage).sort((a, b) => a - b); return mileage[Math.floor((mileage.length - 1) * 0.1)]; })(),
      p25: (() => { const mileage = candidates.map((row) => row.mileage).sort((a, b) => a - b); return mileage[Math.floor((mileage.length - 1) * 0.25)]; })(),
      p75: (() => { const mileage = candidates.map((row) => row.mileage).sort((a, b) => a - b); return mileage[Math.floor((mileage.length - 1) * 0.75)]; })(),
      p90: (() => { const mileage = candidates.map((row) => row.mileage).sort((a, b) => a - b); return mileage[Math.floor((mileage.length - 1) * 0.9)]; })()
    } : null,
    cityDistribution: counts(candidates.map((row) => row.city)),
    heavyDamageDistribution: counts(candidates.map((row) => row.heavyDamageRecord)),
    bodyPartConditionDistribution: candidates.reduce<Record<string, Record<string, number>>>((result, row) => {
      if (row.damageParts && typeof row.damageParts === "object" && !Array.isArray(row.damageParts)) {
        for (const [part, condition] of Object.entries(row.damageParts as Record<string, unknown>)) {
          const key = String(condition);
          result[part] ??= {};
          result[part][key] = (result[part][key] ?? 0) + 1;
        }
      }
      return result;
    }, {}),
    tramerReportedCount: candidates.filter((row) => row.tramerAmount !== null).length,
    verifiedAtLatest: candidates.reduce<Date | null>((value, row) => row.verifiedAt && (!value || row.verifiedAt > value) ? row.verifiedAt : value, null)?.toISOString() ?? null,
    priceBasis: "asking_price_only; realized sale price is stored separately and is not mixed into listing statistics"
  };
}

export async function marketCoverage(prisma: PrismaClient, now = new Date()) {
  const staleAfter = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const sources = await prisma.marketDataSource.findMany({
    orderBy: { key: "asc" },
    select: {
      key: true,
      id: true,
      displayName: true,
      kind: true,
      accessApproved: true,
      reliabilityScore: true,
      reliabilityEvidence: true,
      termsReference: true,
      importRuns: { orderBy: { startedAt: "desc" }, take: 1, select: { status: true, startedAt: true, completedAt: true, receivedCount: true, acceptedCount: true, rejectedCount: true, errorMessage: true } }
    }
  });
  return {
    asOf: now.toISOString(),
    staleThresholdDays: 30,
    sources: await Promise.all(sources.map(async (source) => {
      const base = { sourceId: source.id };
      const [totalListings, verifiedListings, pendingListings, activeListings, staleActiveListings] = await Promise.all([
        prisma.marketListing.count({ where: base }),
        prisma.marketListing.count({ where: { ...base, validationState: MarketValidationState.source_verified } }),
        prisma.marketListing.count({ where: { ...base, validationState: MarketValidationState.pending } }),
        prisma.marketListing.count({ where: { ...base, listingState: MarketListingState.active } }),
        prisma.marketListing.count({ where: { ...base, listingState: MarketListingState.active, lastSeenAt: { lt: staleAfter } } })
      ]);
      return {
        key: source.key,
        displayName: source.displayName,
        kind: source.kind,
        accessApproved: source.accessApproved,
        reliabilityScore: source.reliabilityScore,
        reliabilityEvidence: source.reliabilityEvidence,
        termsReference: source.termsReference,
        totalListings,
        verifiedListings,
        pendingListings,
        activeListings,
        staleActiveListings,
        latestImport: source.importRuns[0] ?? null
      };
    }))
  };
}
