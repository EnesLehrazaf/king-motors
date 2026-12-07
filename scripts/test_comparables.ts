import assert from "node:assert/strict";
import { analyzeComparables, type ComparableRecord, type ComparableTarget } from "../apps/api/src/modules/market-data/comparables-engine";

const now = new Date("2026-11-30T12:00:00Z");
const target: ComparableTarget = {
  combinationId: "fiat-egea-lounge-2021", variantId: "egea-14-fire-lounge", brand: "Fiat", series: "Egea", package: "Lounge",
  modelYear: 2021, engineSize: "1.4", enginePower: "95", fuelType: "Benzin", transmission: "Manuel", bodyType: "Sedan",
  mileage: 100_000, city: "İstanbul", tramerAmount: 0, heavyDamageRecord: false,
  damageParts: { sol_on_kapi: "original" }, equipment: ["cruise_control"]
};
function record(index: number, overrides: Partial<ComparableRecord> = {}): ComparableRecord {
  return {
    listingId: `listing-${index}`, sourceId: "source-a", sourceKey: "licensed-feed", sourceKind: "MANUAL", sourceApproved: false,
    sourceReliability: 0.9, sourceListingId: `external-${index}`, combinationId: target.combinationId, variantId: target.variantId,
    brand: target.brand, series: target.series, package: target.package, modelYear: target.modelYear,
    engineSize: target.engineSize, enginePower: target.enginePower, fuelType: target.fuelType, transmission: target.transmission, bodyType: target.bodyType,
    collectedAt: new Date(now.getTime() - DAY), lastSeenAt: new Date(now.getTime() - DAY), listingState: "active",
    validationState: "source_verified", validationEvidence: "fixture evidence", currency: "TRY", askingPrice: 700_000 + index * 10_000,
    realizedSalePrice: null, realizedSaleAt: null, mileage: target.mileage, city: target.city!, tramerAmount: 0,
    heavyDamageRecord: false, damageParts: { sol_on_kapi: "original" }, equipment: ["cruise_control"], ...overrides
  };
}
const DAY = 86_400_000;

const empty = analyzeComparables(target, [], now);
assert.equal(empty.status, "insufficient_data");
assert.equal(empty.askingListings.weightedMedian, null, "No real records means no asking-price estimate");
assert.equal(empty.realizedSales.weightedMedian, null, "No real records means no realized-sale estimate");

const candidates = [0, 1, 2, 3, 4].map((i) => record(i));
candidates.push(record(5, { askingPrice: 3_000_000 }));
candidates.push(record(6, { variantId: "egea-14-fire-easy", package: "Easy" }));
candidates.push(record(7, { listingId: "stale", sourceListingId: "stale", lastSeenAt: new Date(now.getTime() - 31 * DAY) }));
candidates.push(record(8, { listingId: "duplicate", sourceListingId: "external-0" }));
const result = analyzeComparables(target, candidates, now);
assert.equal(result.askingListings.status, "sufficient_data");
assert.equal(result.askingListings.fullMatches, 6);
assert.equal(result.askingListings.approximateMatches, 0);
assert.equal(result.askingListings.outlierCount, 1);
assert.equal(result.askingListings.priceDistribution?.max, 740_000, "IQR/MAD outlier must not affect the reported distribution");
assert.ok(result.exclusions.some((item) => item.reason === "different_trim_or_technical_variant"));
assert.ok(result.exclusions.some((item) => item.reason === "stale_listing_over_30_days"));
assert.ok(result.exclusions.some((item) => item.reason === "duplicate_source_listing_id"));

const approximate = record(20, { combinationId: "fiat-egea-lounge-2020", modelYear: 2020, mileage: 145_000, city: "Ankara" });
const widened = analyzeComparables(target, [approximate], now);
assert.equal(widened.askingListings.status, "insufficient_data");
assert.ok(widened.askingListings.expansion.some((step) => step.step === "region" && step.candidateCount === 1));
assert.equal(widened.askingListings.approximateMatches, 1, "same technical/package variant at another year stays explicitly approximate");

const mileageExpanded = analyzeComparables(target, [record(21), record(22, { mileage: 125_000 })], now);
assert.equal(mileageExpanded.askingListings.expansion[0]?.candidateCount, 1);
assert.equal(mileageExpanded.askingListings.expansion[1]?.candidateCount, 2);
assert.equal(mileageExpanded.askingListings.fullMatches, 1);
assert.equal(mileageExpanded.askingListings.approximateMatches, 1, "same catalog combination outside the strict mileage band is approximate");

const soldRows = [0, 1, 2, 3, 4].map((i) => record(30 + i, {
  listingState: "sold", realizedSalePrice: 680_000 + i * 8_000,
  realizedSaleAt: new Date(now.getTime() - DAY),
  lastSeenAt: new Date(now.getTime() - DAY)
}));
const saleAnalysis = analyzeComparables(target, soldRows, now);
assert.equal(saleAnalysis.askingListings.sampleCount, 0, "Sold cars are not current asking-price observations");
assert.equal(saleAnalysis.askingListings.weightedMedian, null);
assert.equal(saleAnalysis.realizedSales.status, "sufficient_data");
assert.equal(saleAnalysis.realizedSales.weightedMedian, 696_000);

console.log("Comparable matching/statistics tests passed (isolated fixtures; no market rows written).");
