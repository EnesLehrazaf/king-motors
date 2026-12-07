import { z } from "zod";
import { commercialCostCategories } from "./commercial-offer.engine";

const moneyText = z.string().regex(/^(0|[1-9]\d{0,11})(\.\d{1,2})?$/, "Tutar TRY cinsinden en fazla iki ondalık basamakla metin olmalı.");
const basisPoints = z.number().int().min(0).max(10_000);
const evidence = z.string().trim().min(3).max(512);
const costKey = z.string().trim().regex(/^[a-z0-9][a-z0-9._-]{1,79}$/);
const category = z.enum(commercialCostCategories);

const costItem = z.discriminatedUnion("method", [
  z.object({ category, method: z.literal("unknown") }).strict(),
  z.object({ category, method: z.literal("fixed"), amount: moneyText, costKey, evidenceReference: evidence }).strict(),
  z.object({ category, method: z.literal("sale_bps"), rateBps: basisPoints, costKey, evidenceReference: evidence }).strict(),
  z.object({ category, method: z.literal("purchase_bps"), rateBps: basisPoints, costKey, evidenceReference: evidence }).strict(),
  z.object({ category: z.literal("inventory_waiting"), method: z.literal("per_inventory_day"), amount: moneyText, costKey, evidenceReference: evidence }).strict(),
  z.object({ category: z.literal("capital_financing"), method: z.literal("capital_time"), costKey, evidenceReference: evidence }).strict()
]);

export const commercialPolicyParametersSchema = z.object({
  costs: z.array(costItem).length(commercialCostCategories.length).refine(
    (items) => new Set(items.map((item) => item.category)).size === commercialCostCategories.length
      && commercialCostCategories.every((item) => items.some((cost) => cost.category === item)),
    "Her gider kategorisi bir kez tanımlanmalı; eksik veya mükerrer gider kabul edilmez."
  ),
  targets: z.object({
    targetNetProfit: moneyText,
    minimumAcceptableProfit: moneyText,
    targetProfitMarginBps: basisPoints,
    targetCostReturnBps: basisPoints,
    evidenceReference: evidence
  }).strict(),
  inventory: z.object({ expectedDays: z.number().int().min(1).max(3650), annualCapitalRateBps: basisPoints, evidenceReference: evidence }).strict(),
  stress: z.object({
    salePriceDeclineBps: basisPoints,
    extraInventoryDays: z.number().int().min(0).max(3650),
    unexpectedRepairCost: moneyText,
    evidenceReference: evidence
  }).strict()
}).strict().superRefine((value, context) => {
  const saleBps = value.costs.filter((item) => item.method === "sale_bps").reduce((sum, item) => sum + (item.method === "sale_bps" ? item.rateBps : 0), 0);
  if (saleBps >= 10_000) context.addIssue({ code: "custom", path: ["costs"], message: "Satış fiyatına bağlı maliyet oranları birlikte %100'ün altında olmalı." });
  const keys = value.costs.flatMap((item) => "costKey" in item ? [item.costKey] : []);
  if (new Set(keys).size !== keys.length) context.addIssue({ code: "custom", path: ["costs"], message: "Aynı gider kimliği birden fazla kategoride kullanılamaz." });
});

export const createCommercialPolicySchema = z.object({
  policyKey: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,79}$/),
  segmentKey: z.string().trim().min(5).max(128),
  effectiveFrom: z.string().datetime({ offset: true }),
  effectiveTo: z.string().datetime({ offset: true }).nullable().optional(),
  parameters: commercialPolicyParametersSchema
}).strict().superRefine((value, context) => {
  if (value.effectiveTo && new Date(value.effectiveTo) <= new Date(value.effectiveFrom)) {
    context.addIssue({ code: "custom", path: ["effectiveTo"], message: "Geçerlilik bitişi başlangıçtan sonra olmalı." });
  }
});

export const commercialCalculationRequestSchema = z.object({
  policyKey: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,79}$/),
  version: z.number().int().positive(),
  valuation: z.unknown(),
  proposedPurchasePrice: moneyText.optional()
}).strict();

export const calibrationEvidenceSchema = z.object({
  evidenceReference: evidence,
  datasetVersion: z.string().trim().min(8).max(128),
  dataSha256: z.string().regex(/^[a-f0-9]{64}$/),
  evaluationReportSha256: z.string().regex(/^[a-f0-9]{64}$/),
  outOfTimeTestRows: z.number().int().positive(),
  verifiedRealizedTransactions: z.number().int().positive(),
  evaluatedAt: z.string().datetime({ offset: true })
}).strict();

export type CreateCommercialPolicyInput = z.infer<typeof createCommercialPolicySchema>;
export type ValidatedCommercialPolicyParameters = z.infer<typeof commercialPolicyParametersSchema>;
