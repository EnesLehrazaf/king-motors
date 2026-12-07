import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";

const D = Prisma.Decimal;
const ROUND_MONEY = D.ROUND_HALF_UP;
const COST_CATEGORIES = [
  "inspection", "mechanical_repair", "body_repair", "notary_transfer", "tax_accounting",
  "logistics", "marketing", "warranty_after_sales", "inventory_waiting", "capital_financing", "other_operations"
] as const;

export type CostCategory = typeof COST_CATEGORIES[number];
export type CostItem = {
  category: CostCategory;
  method: "unknown" | "fixed" | "sale_bps" | "purchase_bps" | "per_inventory_day" | "capital_time";
  amount?: string;
  rateBps?: number;
  costKey?: string;
  evidenceReference?: string;
};
export type CommercialPolicyParameters = {
  costs: CostItem[];
  targets: { targetNetProfit: string; minimumAcceptableProfit: string; targetProfitMarginBps: number; targetCostReturnBps: number };
  inventory: { expectedDays: number; annualCapitalRateBps: number };
  stress: { salePriceDeclineBps: number; extraInventoryDays: number; unexpectedRepairCost: string };
};
export type MarketPriceStats = {
  status: "sufficient_data" | "insufficient_data";
  weightedMedian: number | null;
  weightedPercentiles: { p25: number | null; p50: number | null; p75: number | null } | null;
  sampleCount: number;
  effectiveSampleSize: number;
  meanDataAgeDays: number | null;
};
export type CommercialMarketEvidence = {
  combinationId: string;
  datasetVersion: string;
  snapshotId: string;
  asking: MarketPriceStats;
  realizedSales: MarketPriceStats;
  analysisStatus: string;
};
export type CommercialModelEvidence = {
  sha256: string | null;
  verified: boolean;
  rawMlPrediction: string | null;
  marketRangeLow: string | null;
  marketRangeHigh: string | null;
};
export type CommercialPolicyEvidence = {
  policyKey: string;
  version: number;
  segmentKey: string;
  status: string;
  calibrationStatus: string;
  parameters: CommercialPolicyParameters;
};

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const object = value as Record<string, unknown>;
    return `{${Object.keys(object).sort().map((key) => `${JSON.stringify(key)}:${stableJson(object[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function decimal(value: string | number, label: string): InstanceType<typeof D> {
  try {
    const parsed = new D(value);
    if (!parsed.isFinite()) throw new Error();
    return parsed;
  } catch {
    throw new TypeError(`${label} must be a finite decimal value`);
  }
}

function money(value: InstanceType<typeof D>): string {
  return value.toDecimalPlaces(2, ROUND_MONEY).toFixed(2);
}

function hash(value: unknown): string {
  return createHash("sha256").update(stableJson(value)).digest("hex");
}

function blockedResult(
  status: string,
  reasons: string[],
  layers: Record<string, unknown>,
  fingerprint: string
) {
  return {
    calculationVersion: "commercial-offer-engine-v1",
    calculationStatus: status,
    reasons: [...new Set(reasons)],
    fingerprint,
    layers,
    riskFactors: {
      salesVelocity: "unavailable",
      liquidityScore: null,
      riskPercent: null,
      note: "Satış hızı ve risk oranı için doğrulanmış veri yok; puan üretilmedi."
    },
    scenarios: null,
    commercialOfferEligible: false as const,
    customerOfferCreated: false as const
  };
}

function scenario(
  name: "optimistic" | "expected" | "pessimistic",
  salePriceValue: number,
  days: number,
  extraRepair: InstanceType<typeof D>,
  policy: CommercialPolicyParameters,
  proposedPurchasePrice?: string
) {
  const salePrice = decimal(salePriceValue, `${name}.salePrice`).toDecimalPlaces(2, ROUND_MONEY);
  const p = policy;
  const saleBps = p.costs.filter((item) => item.method === "sale_bps").reduce((sum, item) => sum + (item.rateBps ?? 0), 0);
  const purchaseBps = p.costs.filter((item) => item.method === "purchase_bps").reduce((sum, item) => sum + (item.rateBps ?? 0), 0);
  const hasCapitalTimeFormula = p.costs.some((item) => item.category === "capital_financing" && item.method === "capital_time");
  // Basis-point annual rate × days / 365 days / 10,000 bps.
  const capitalRatio = hasCapitalTimeFormula ? new D(p.inventory.annualCapitalRateBps).mul(days).div(3_650_000) : new D(0);
  const purchaseRatio = new D(purchaseBps).div(10000).plus(capitalRatio);
  const saleRatio = new D(saleBps).div(10000);
  const fixedCosts = p.costs.reduce((sum, item) => {
    if (item.method === "fixed") return sum.plus(decimal(item.amount!, `${item.category}.amount`));
    if (item.method === "per_inventory_day") return sum.plus(decimal(item.amount!, `${item.category}.dailyAmount`).mul(days));
    return sum;
  }, new D(0)).plus(extraRepair);
  const targetNet = decimal(p.targets.targetNetProfit, "targetNetProfit");
  const minimumProfit = decimal(p.targets.minimumAcceptableProfit, "minimumAcceptableProfit");
  const requiredProfit = D.max(targetNet, minimumProfit);
  const denominator = new D(1).plus(purchaseRatio);
  const safeLimitForProfit = salePrice.mul(new D(1).minus(saleRatio)).minus(fixedCosts).minus(requiredProfit).div(denominator);
  const targetMargin = salePrice.mul(p.targets.targetProfitMarginBps).div(10000);
  const safeLimitForMargin = salePrice.mul(new D(1).minus(saleRatio)).minus(fixedCosts).minus(targetMargin).div(denominator);
  const costReturn = new D(p.targets.targetCostReturnBps).div(10000);
  const costReturnNumerator = salePrice.mul(new D(1).minus(saleRatio).minus(costReturn.mul(saleRatio)))
    .minus(fixedCosts.mul(new D(1).plus(costReturn)));
  const safeLimitForCostReturn = costReturnNumerator.div(denominator.mul(new D(1).plus(costReturn)));
  const maximumPurchase = D.min(safeLimitForProfit, safeLimitForMargin, safeLimitForCostReturn).toDecimalPlaces(2, D.ROUND_DOWN);
  const safeMaximum = maximumPurchase.gt(0) ? maximumPurchase : null;
  const evaluatedPurchase = proposedPurchasePrice ? decimal(proposedPurchasePrice, "proposedPurchasePrice") : safeMaximum;
  const breakEvenSalesPrice = evaluatedPurchase == null
    ? null
    : evaluatedPurchase.mul(denominator).plus(fixedCosts).div(new D(1).minus(saleRatio)).toDecimalPlaces(2, ROUND_MONEY);
  const costAmounts: Array<{ category: string; method: string; costKey: string | null; amount: string | null; evidenceReference: string | null }> = p.costs.map((item) => {
    let amount: InstanceType<typeof D> | null = new D(0);
    if (item.method === "fixed") amount = decimal(item.amount!, `${item.category}.amount`);
    else if (item.method === "sale_bps") amount = salePrice.mul(item.rateBps ?? 0).div(10000);
    else if (item.method === "purchase_bps") amount = evaluatedPurchase ? evaluatedPurchase.mul(item.rateBps ?? 0).div(10000) : null;
    else if (item.method === "per_inventory_day") amount = decimal(item.amount!, `${item.category}.dailyAmount`).mul(days);
    else if (item.method === "capital_time") amount = evaluatedPurchase ? evaluatedPurchase.mul(p.inventory.annualCapitalRateBps).mul(days).div(3_650_000) : null;
    return { category: item.category, method: item.method, costKey: item.costKey ?? null, amount: amount == null ? null : money(amount), evidenceReference: item.evidenceReference ?? null };
  });
  if (extraRepair.gt(0)) costAmounts.push({ category: "unexpected_repair_stress", method: "stress_increment", costKey: "stress.unexpected_repair", amount: money(extraRepair), evidenceReference: "policy-stress-assumption" });
  const operatingCosts = costAmounts.some((item) => item.amount == null)
    ? null
    : costAmounts.reduce((sum, item) => sum.plus(item.amount!), new D(0));
  const totalCost = evaluatedPurchase == null || operatingCosts == null ? null : evaluatedPurchase.plus(operatingCosts);
  const netProfit = totalCost == null ? null : salePrice.minus(totalCost);
  const profitMarginBps = netProfit == null ? null : netProfit.div(salePrice).mul(10000).toDecimalPlaces(0, ROUND_MONEY).toNumber();
  const costReturnBps = netProfit == null || totalCost!.eq(0) ? null : netProfit.div(totalCost!).mul(10000).toDecimalPlaces(0, ROUND_MONEY).toNumber();
  const annualizedCapitalReturnBps = netProfit == null || evaluatedPurchase == null || evaluatedPurchase.eq(0) || days <= 0
    ? null
    : netProfit.div(evaluatedPurchase).mul(36500).div(days).toDecimalPlaces(0, ROUND_MONEY).toNumber();
  return {
    name,
    expectedSalePrice: money(salePrice),
    holdingDays: days,
    evaluatedPurchasePrice: evaluatedPurchase == null ? null : money(evaluatedPurchase),
    costs: costAmounts,
    totalCosts: operatingCosts == null ? null : money(operatingCosts),
    breakEvenSalesPrice: breakEvenSalesPrice == null ? null : money(breakEvenSalesPrice),
    maximumSafePurchasePrice: safeMaximum == null ? null : money(safeMaximum),
    netProfit: netProfit == null ? null : money(netProfit),
    profitMarginBps,
    costReturnBps,
    annualizedCapitalReturnBps,
    proposedPurchaseWithinPolicy: proposedPurchasePrice == null || safeMaximum == null
      ? null
      : decimal(proposedPurchasePrice, "proposedPurchasePrice").lte(safeMaximum)
  };
}

export function calculateCommercialScenarios(input: {
  policy: CommercialPolicyEvidence;
  market: CommercialMarketEvidence;
  model: CommercialModelEvidence;
  manualReviewReasons: string[];
  proposedPurchasePrice?: string;
}) {
  const { policy, market, model } = input;
  const layers = {
    rawMlPrediction: model.rawMlPrediction,
    mlPredictedMarketRange: { low: model.marketRangeLow, high: model.marketRangeHigh },
    comparableAskingWeightedMedian: market.asking.weightedMedian == null ? null : money(decimal(market.asking.weightedMedian, "askingMedian")),
    verifiedRealizedSaleWeightedMedian: market.realizedSales.weightedMedian == null ? null : money(decimal(market.realizedSales.weightedMedian, "realizedSaleMedian")),
    expectedSalePriceSource: "verified_realized_sale_distribution",
    maximumSafePurchasePrice: null,
    customerCommercialOffer: null
  };
  const fingerprintInput = {
    engineVersion: "commercial-offer-engine-v1",
    policy: { key: policy.policyKey, version: policy.version, parameters: policy.parameters, status: policy.status, calibrationStatus: policy.calibrationStatus },
    market,
    model,
    manualReviewReasons: [...input.manualReviewReasons].sort(),
    proposedPurchasePrice: input.proposedPurchasePrice ?? null
  };
  const fingerprint = hash(fingerprintInput);
  const reasons: string[] = [];
  if (market.analysisStatus !== "analysis_available" || market.realizedSales.status !== "sufficient_data" || !market.realizedSales.weightedPercentiles) reasons.push("verified_realized_sale_data_insufficient");
  if (policy.status !== "active") reasons.push("commercial_policy_not_active");
  if (policy.calibrationStatus !== "verified") reasons.push("commercial_policy_not_calibrated");
  if (!model.verified || !model.sha256 || !/^[a-f0-9]{64}$/.test(model.sha256)) reasons.push("model_not_independently_verified");
  if (!policy.segmentKey || policy.segmentKey !== market.combinationId) reasons.push("policy_segment_mismatch");
  if (input.manualReviewReasons.length) reasons.push("manual_review_required");
  const unknownCosts = policy.parameters.costs.filter((item) => item.method === "unknown").map((item) => item.category);
  if (unknownCosts.length) reasons.push(`unknown_costs:${unknownCosts.join(",")}`);
  if (reasons.some((reason) => reason !== "manual_review_required") || unknownCosts.length) {
    return blockedResult("blocked", reasons, layers, fingerprint);
  }
  if (input.manualReviewReasons.length) return blockedResult("manual_review_required", reasons, layers, fingerprint);

  const percentiles = market.realizedSales.weightedPercentiles!;
  const expectedDays = policy.parameters.inventory.expectedDays;
  const stress = policy.parameters.stress;
  const downsideMultiplier = new D(10000 - stress.salePriceDeclineBps).div(10000);
  const scenarios = [
    scenario("optimistic", percentiles.p75!, expectedDays, new D(0), policy.parameters, input.proposedPurchasePrice),
    scenario("expected", percentiles.p50!, expectedDays, new D(0), policy.parameters, input.proposedPurchasePrice),
    scenario(
      "pessimistic",
      decimal(percentiles.p25!, "realizedSaleP25").mul(downsideMultiplier).toNumber(),
      expectedDays + stress.extraInventoryDays,
      decimal(stress.unexpectedRepairCost, "unexpectedRepairCost"),
      policy.parameters,
      input.proposedPurchasePrice
    )
  ];
  const riskFactors = {
    salesVelocity: "unavailable",
    liquidityScore: null,
    priceDispersion: percentiles.p50! > 0 ? {
      realizedSaleP25ToP75Bps: decimal(percentiles.p75!, "p75").minus(percentiles.p25!).div(percentiles.p50!).mul(10000).toDecimalPlaces(0, ROUND_MONEY).toNumber()
    } : null,
    realizedSaleSampleCount: market.realizedSales.sampleCount,
    realizedSaleEffectiveSampleSize: market.realizedSales.effectiveSampleSize,
    realizedSaleMeanAgeDays: market.realizedSales.meanDataAgeDays,
    askingListingSampleCount: market.asking.sampleCount,
    askingListingMeanAgeDays: market.asking.meanDataAgeDays,
    modelRangeWidth: model.marketRangeLow && model.marketRangeHigh
      ? money(decimal(model.marketRangeHigh, "modelRangeHigh").minus(decimal(model.marketRangeLow, "modelRangeLow")))
      : null,
    modelConfidencePercentage: null,
    damageReviewReasons: input.manualReviewReasons
  };
  return {
    calculationVersion: "commercial-offer-engine-v1",
    calculationStatus: "ready_for_internal_review",
    reasons: [],
    fingerprint,
    layers,
    riskFactors,
    scenarios,
    commercialOfferEligible: false as const,
    customerOfferCreated: false as const
  };
}

export const commercialCostCategories = COST_CATEGORIES;
