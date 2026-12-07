import { Prisma } from "@prisma/client";
import type { PrismaService } from "../prisma/prisma.service";
import { analyzeComparables, type ComparableRecord, type ComparablesRequest } from "./comparables-engine";

const listingInclude = {
  source: true,
  canonicalCombination: { include: { variant: true } }
} satisfies Prisma.MarketListingInclude;

function numberOrNull(value: Prisma.Decimal | null) { return value == null ? null : Number(value.toString()); }
function asStringMap(value: Prisma.JsonValue): Record<string, string> {
  if (!value || Array.isArray(value) || typeof value !== "object") return {};
  return Object.fromEntries(Object.entries(value).filter(([, item]) => typeof item === "string")) as Record<string, string>;
}
function asStringArray(value: Prisma.JsonValue): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

export async function comparableMarketAnalysis(prisma: PrismaService, input: ComparablesRequest) {
  const target = await prisma.vehicleCatalogCombination.findUnique({
    where: { id: input.combinationId }, include: { variant: true }
  });
  if (!target) return null;

  const candidates = await prisma.marketListing.findMany({
    where: { canonicalCombination: { is: { variant: { is: { brand: target.variant.brand, series: target.variant.series } } } } },
    include: listingInclude,
    orderBy: { collectedAt: "desc" },
    take: 20_000
  });
  const rows: ComparableRecord[] = candidates.map((listing) => ({
    listingId: listing.id,
    sourceId: listing.sourceId,
    sourceKey: listing.source.key,
    sourceKind: listing.source.kind,
    sourceApproved: listing.source.accessApproved,
    sourceReliability: listing.source.reliabilityScore,
    sourceListingId: listing.sourceListingId,
    combinationId: listing.canonicalCombinationId,
    variantId: listing.canonicalCombination.variantId,
    brand: listing.canonicalCombination.variant.brand,
    series: listing.canonicalCombination.variant.series,
    package: listing.canonicalCombination.variant.equipmentPackage,
    modelYear: listing.canonicalCombination.modelYear,
    engineSize: listing.canonicalCombination.variant.engineSize,
    enginePower: listing.canonicalCombination.variant.enginePower,
    fuelType: listing.canonicalCombination.variant.fuelType,
    transmission: listing.canonicalCombination.variant.transmission,
    bodyType: listing.canonicalCombination.variant.bodyType,
    collectedAt: listing.collectedAt,
    lastSeenAt: listing.lastSeenAt,
    listingState: listing.listingState,
    validationState: listing.validationState,
    validationEvidence: listing.validationEvidence,
    currency: listing.currency,
    askingPrice: Number(listing.askingPrice.toString()),
    realizedSalePrice: numberOrNull(listing.realizedSalePrice),
    realizedSaleAt: listing.realizedSaleAt,
    mileage: listing.mileage,
    city: listing.city,
    tramerAmount: numberOrNull(listing.tramerAmount),
    heavyDamageRecord: listing.heavyDamageRecord,
    damageParts: asStringMap(listing.damageParts),
    equipment: asStringArray(listing.equipment)
  }));

  const result = analyzeComparables({
    ...input,
    variantId: target.variantId,
    brand: target.variant.brand,
    series: target.variant.series,
    package: target.variant.equipmentPackage,
    modelYear: target.modelYear,
    engineSize: target.variant.engineSize,
    enginePower: target.variant.enginePower,
    fuelType: target.variant.fuelType,
    transmission: target.variant.transmission,
    bodyType: target.variant.bodyType
  }, rows);
  return { ...result, candidateScan: { scanned: candidates.length, limit: 20_000, limitReached: candidates.length === 20_000 } };
}
