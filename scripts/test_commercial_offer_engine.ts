import assert from "node:assert/strict";
import {
  calculateCommercialScenarios,
  type CommercialMarketEvidence,
  type CommercialModelEvidence,
  type CommercialPolicyEvidence,
  type CommercialPolicyParameters
} from "../apps/api/src/modules/commercial-offers/commercial-offer.engine";
import { commercialPolicyParametersSchema, createCommercialPolicySchema } from "../apps/api/src/modules/commercial-offers/commercial-offer.schemas";

const fixtureOnly = "isolated-test-fixture-not-market-data";
const parameters: CommercialPolicyParameters = {
  costs: [
    { category: "inspection", method: "fixed", amount: "5000", costKey: "inspection.base", evidenceReference: fixtureOnly },
    { category: "mechanical_repair", method: "fixed", amount: "20000", costKey: "repair.mechanical", evidenceReference: fixtureOnly },
    { category: "body_repair", method: "fixed", amount: "0", costKey: "repair.body", evidenceReference: fixtureOnly },
    { category: "notary_transfer", method: "fixed", amount: "1000", costKey: "transfer.notary", evidenceReference: fixtureOnly },
    { category: "tax_accounting", method: "fixed", amount: "1000", costKey: "finance.tax-accounting", evidenceReference: fixtureOnly },
    { category: "logistics", method: "fixed", amount: "5000", costKey: "operations.logistics", evidenceReference: fixtureOnly },
    { category: "marketing", method: "fixed", amount: "5000", costKey: "sales.marketing", evidenceReference: fixtureOnly },
    { category: "warranty_after_sales", method: "fixed", amount: "10000", costKey: "warranty.reserve", evidenceReference: fixtureOnly },
    { category: "inventory_waiting", method: "per_inventory_day", amount: "100", costKey: "inventory.storage", evidenceReference: fixtureOnly },
    { category: "capital_financing", method: "capital_time", costKey: "capital.annualized", evidenceReference: fixtureOnly },
    { category: "other_operations", method: "fixed", amount: "1000", costKey: "operations.other", evidenceReference: fixtureOnly }
  ],
  targets: { targetNetProfit: "30000", minimumAcceptableProfit: "20000", targetProfitMarginBps: 500, targetCostReturnBps: 500, evidenceReference: fixtureOnly },
  inventory: { expectedDays: 60, annualCapitalRateBps: 2500, evidenceReference: fixtureOnly },
  stress: { salePriceDeclineBps: 1000, extraInventoryDays: 30, unexpectedRepairCost: "15000", evidenceReference: fixtureOnly }
};
const policy: CommercialPolicyEvidence = {
  policyKey: "fixture-policy", version: 1, segmentKey: "veh_fixture_2021_egea",
  status: "active", calibrationStatus: "verified", parameters
};
const market: CommercialMarketEvidence = {
  combinationId: "veh_fixture_2021_egea", datasetVersion: "fixture-market-version-01", snapshotId: "a".repeat(64), analysisStatus: "analysis_available",
  asking: { status: "sufficient_data", weightedMedian: 980000, weightedPercentiles: { p25: 950000, p50: 980000, p75: 1020000 }, sampleCount: 8, effectiveSampleSize: 6.2, meanDataAgeDays: 4 },
  realizedSales: { status: "sufficient_data", weightedMedian: 900000, weightedPercentiles: { p25: 850000, p50: 900000, p75: 950000 }, sampleCount: 9, effectiveSampleSize: 6.7, meanDataAgeDays: 18 }
};
const model: CommercialModelEvidence = {
  sha256: "b".repeat(64), verified: true, rawMlPrediction: "910000.00", marketRangeLow: "850000.00", marketRangeHigh: "960000.00"
};

function calculate(overrides: Partial<Parameters<typeof calculateCommercialScenarios>[0]> = {}) {
  return calculateCommercialScenarios({ policy, market, model, manualReviewReasons: [], ...overrides });
}

const normal = calculate({ proposedPurchasePrice: "750000.00" });
assert.equal(normal.calculationStatus, "ready_for_internal_review");
assert.equal(normal.commercialOfferEligible, false);
assert.equal(normal.customerOfferCreated, false);
assert.deepEqual(normal.scenarios?.map((item) => item.name), ["optimistic", "expected", "pessimistic"]);
assert.equal(normal.scenarios?.[1]?.expectedSalePrice, "900000.00");
assert.equal(normal.scenarios?.[2]?.holdingDays, 90);
assert.equal(normal.scenarios?.[0]?.holdingDays, 60);
assert.equal(normal.scenarios?.[2]?.expectedSalePrice, "765000.00");
assert.ok(normal.scenarios?.[2]?.costs.some((item) => item.category === "unexpected_repair_stress" && item.amount === "15000.00"));
assert.equal(normal.layers.comparableAskingWeightedMedian, "980000.00");
assert.equal(normal.layers.verifiedRealizedSaleWeightedMedian, "900000.00");
assert.ok((normal.scenarios?.[1]?.maximumSafePurchasePrice ?? "0") > "0");
assert.equal(normal.scenarios?.[1]?.proposedPurchaseWithinPolicy, true);
assert.equal(JSON.stringify(normal), JSON.stringify(calculate({ proposedPurchasePrice: "750000.00" })), "same inputs and versions must reproduce the same trace");
assert.notEqual(normal.fingerprint, calculate({ policy: { ...policy, version: 2 }, proposedPurchasePrice: "750000.00" }).fingerprint, "policy version changes must change the fingerprint");

const expensiveRepair = calculate({ policy: { ...policy, parameters: { ...parameters, costs: parameters.costs.map((item) => item.category === "mechanical_repair" ? { ...item, amount: "950000" } : item) } } });
assert.equal(expensiveRepair.calculationStatus, "ready_for_internal_review");
assert.equal(expensiveRepair.scenarios?.[1]?.maximumSafePurchasePrice, null);

const lowMargin = calculate({ policy: { ...policy, parameters: { ...parameters, targets: { ...parameters.targets, targetNetProfit: "1000000" } } } });
assert.equal(lowMargin.scenarios?.[1]?.maximumSafePurchasePrice, null);

const unknownCost = calculate({ policy: { ...policy, parameters: { ...parameters, costs: parameters.costs.map((item) => item.category === "tax_accounting" ? { category: "tax_accounting", method: "unknown" } : item) as CommercialPolicyParameters["costs"] } } });
assert.equal(unknownCost.calculationStatus, "blocked");
assert.equal(unknownCost.scenarios, null);
assert.ok(unknownCost.reasons.some((reason) => reason.includes("unknown_costs:tax_accounting")));

const insufficientSales = calculate({ market: { ...market, realizedSales: { ...market.realizedSales, status: "insufficient_data", weightedPercentiles: null } } });
assert.equal(insufficientSales.calculationStatus, "blocked");
assert.equal(insufficientSales.scenarios, null);

const uncalibrated = calculate({ policy: { ...policy, calibrationStatus: "unverified" } });
assert.equal(uncalibrated.calculationStatus, "blocked");
assert.ok(uncalibrated.reasons.includes("commercial_policy_not_calibrated"));

const unverifiedModel = calculate({ model: { ...model, verified: false } });
assert.equal(unverifiedModel.calculationStatus, "blocked");
assert.ok(unverifiedModel.reasons.includes("model_not_independently_verified"));

const damaged = calculate({ manualReviewReasons: ["heavy_damage_record"] });
assert.equal(damaged.calculationStatus, "manual_review_required");
assert.equal(damaged.commercialOfferEligible, false);
assert.equal(damaged.scenarios, null);

const malformedCosts = parameters.costs.map((item) => item);
malformedCosts[0] = { ...malformedCosts[0]!, amount: "NaN" } as CommercialPolicyParameters["costs"][number];
assert.equal(commercialPolicyParametersSchema.safeParse({ ...parameters, costs: malformedCosts }).success, false);
assert.equal(commercialPolicyParametersSchema.safeParse({ ...parameters, costs: parameters.costs.slice(1) }).success, false);
assert.equal(commercialPolicyParametersSchema.safeParse({ ...parameters, costs: [...parameters.costs, parameters.costs[0]] }).success, false);
assert.equal(commercialPolicyParametersSchema.safeParse({ ...parameters, costs: parameters.costs.map((item, index) => index === 1 ? { ...item, costKey: parameters.costs[0]?.costKey } : item) }).success, false);
assert.equal(commercialPolicyParametersSchema.safeParse({ ...parameters, costs: parameters.costs.map((item) => item.category === "inspection" ? { ...item, method: "sale_bps", rateBps: 10000 } : item.method === "mechanical_repair" ? { ...item, method: "sale_bps", rateBps: 1 } : item) }).success, false);

const policyDto = {
  policyKey: "fixture-policy", segmentKey: policy.segmentKey,
  effectiveFrom: "2026-12-01T00:00:00Z", parameters
};
assert.equal(createCommercialPolicySchema.safeParse(policyDto).success, true);
assert.equal(createCommercialPolicySchema.safeParse({ ...policyDto, effectiveTo: "2026-11-30T00:00:00Z" }).success, false);
console.log("Commercial offer engine isolated tests passed (fixture-only inputs; no DB or market writes).");
