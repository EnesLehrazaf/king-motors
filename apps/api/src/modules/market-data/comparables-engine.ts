import { z } from "zod";

const partSchema = z.enum(["original", "localPaint", "painted", "replaced", "damaged", "unknown"]);
export const comparablesRequestSchema = z.object({
  combinationId: z.string().trim().min(1).max(128),
  mileage: z.number().int().min(0).max(1_500_000),
  city: z.string().trim().min(1).max(100).optional(),
  tramerAmount: z.number().finite().min(0).max(2_000_000).nullable().optional(),
  heavyDamageRecord: z.boolean().nullable().optional(),
  damageParts: z.record(z.string().max(80), partSchema).optional(),
  equipment: z.array(z.string().trim().min(1).max(80)).max(100).optional()
}).strict();
export type ComparablesRequest = z.infer<typeof comparablesRequestSchema>;

export type ComparableTarget = ComparablesRequest & {
  variantId: string; brand: string; series: string; package: string; modelYear: number;
  engineSize: string; enginePower: string; fuelType: string; transmission: string; bodyType: string;
};
export type ComparableRecord = {
  listingId: string; sourceId: string; sourceKey: string; sourceKind: string;
  sourceApproved: boolean; sourceReliability: number | null; sourceListingId: string;
  combinationId: string; variantId: string; brand: string; series: string; package: string;
  modelYear: number; engineSize: string; enginePower: string; fuelType: string; transmission: string; bodyType: string;
  collectedAt: Date; lastSeenAt: Date; listingState: "active" | "inactive" | "sold" | "unknown";
  validationState: "pending" | "source_verified" | "rejected"; validationEvidence: string | null;
  currency: string; askingPrice: number; realizedSalePrice: number | null; realizedSaleAt: Date | null;
  mileage: number; city: string | null; tramerAmount: number | null; heavyDamageRecord: boolean | null;
  damageParts: Record<string, string>; equipment: string[];
};

const DAY = 86_400_000;
const MIN_EFFECTIVE_N = 5;
const EXPANSIONS = [
  { id: "exact", description: "Aynı kombinasyon, şehir, hasar kaydı ve ±10.000 km", year: 0, km: 10_000, sameCity: true, exactDamage: true },
  { id: "mileage", description: "Aynı kombinasyon, şehir ve bilinen hasar durumu; kilometre ±30.000 km", year: 0, km: 30_000, sameCity: true, exactDamage: true },
  { id: "year", description: "Aynı donanım/motor varyantı, bilinen hasar durumu, ±1 yıl, ±50.000 km ve şehir", year: 1, km: 50_000, sameCity: true, exactDamage: true },
  { id: "region", description: "Aynı donanım/motor varyantı ve bilinen hasar durumu, ±1 yıl, ±50.000 km; tüm şehirler", year: 1, km: 50_000, sameCity: false, exactDamage: true }
] as const;

function clamp(n: number) { return Math.max(0, Math.min(1, n)); }
function sortedPercentile(input: number[], p: number): number | null {
  if (!input.length) return null;
  const values = [...input].sort((a, b) => a - b);
  const position = (values.length - 1) * p;
  const low = Math.floor(position); const high = Math.ceil(position);
  return values[low]! + (values[high]! - values[low]!) * (position - low);
}
function weightedPercentile(input: Array<{ price: number; weight: number }>, p: number): number | null {
  if (!input.length) return null;
  const values = [...input].sort((a, b) => a.price - b.price);
  const total = values.reduce((sum, item) => sum + item.weight, 0);
  const threshold = p * total;
  let sum = 0;
  for (const item of values) { sum += item.weight; if (sum >= threshold) return item.price; }
  return values.at(-1)!.price;
}
function similarity(target: ComparableTarget, row: ComparableRecord, ageDays: number, ageLimit: number) {
  const year = clamp(1 - Math.abs(row.modelYear - target.modelYear) / 3);
  const mileage = clamp(1 - Math.max(0, Math.abs(row.mileage - target.mileage) - 5_000) / 95_000);
  const damageParts = target.damageParts ?? {};
  const partKeys = new Set([...Object.keys(damageParts), ...Object.keys(row.damageParts)]);
  const partMatch = partKeys.size ? [...partKeys].filter((key) => damageParts[key] === row.damageParts[key]).length / partKeys.size : 1;
  const heavy = target.heavyDamageRecord == null || row.heavyDamageRecord == null ? 0.5 : target.heavyDamageRecord === row.heavyDamageRecord ? 1 : 0;
  const damage = 0.7 * partMatch + 0.3 * heavy;
  const tramer = target.tramerAmount == null || row.tramerAmount == null ? 0.5 : clamp(1 - Math.abs(target.tramerAmount - row.tramerAmount) / Math.max(100_000, target.tramerAmount * 0.5));
  const wantedEquipment = new Set(target.equipment ?? []); const rowEquipment = new Set(row.equipment);
  const union = new Set([...wantedEquipment, ...rowEquipment]);
  const equipment = union.size ? [...wantedEquipment].filter((x) => rowEquipment.has(x)).length / union.size : 1;
  const region = !target.city ? 0.5 : row.city?.toLocaleLowerCase("tr-TR") === target.city.toLocaleLowerCase("tr-TR") ? 1 : row.city ? 0.25 : 0;
  const recency = Math.max(0.5, 1 - ageDays / ageLimit * 0.5);
  const parts = { year, mileage, damage, tramer, equipment, region, recency, identity: 1 };
  const value = 45 + 15 * year + 15 * mileage + 10 * damage + 5 * tramer + 5 * equipment + 3 * region + 2 * recency;
  return { value: Math.round(value * 100) / 100, parts };
}
function isFullMatch(target: ComparableTarget, row: ComparableRecord) {
  if (row.combinationId !== target.combinationId || Math.abs(row.mileage - target.mileage) > 10_000) return false;
  if (target.city && row.city?.toLocaleLowerCase("tr-TR") !== target.city.toLocaleLowerCase("tr-TR")) return false;
  if (target.heavyDamageRecord != null && row.heavyDamageRecord !== target.heavyDamageRecord) return false;
  const targetParts = target.damageParts ?? {};
  if (Object.keys(targetParts).length && JSON.stringify(Object.entries(targetParts).sort()) !== JSON.stringify(Object.entries(row.damageParts).sort())) return false;
  if (target.tramerAmount != null && target.tramerAmount !== row.tramerAmount) return false;
  if (target.equipment && JSON.stringify([...target.equipment].sort()) !== JSON.stringify([...row.equipment].sort())) return false;
  return true;
}

function summarize(rows: Array<{ row: ComparableRecord; ageDays: number; similarity: number }>, kind: "asking" | "realized_sale", ageLimit: number) {
  const priced = rows.map((item) => {
    const price = kind === "asking" ? item.row.askingPrice : item.row.realizedSalePrice!;
    const reliability = item.row.sourceReliability == null ? 1 : clamp(item.row.sourceReliability);
    const freshness = Math.max(0.5, 1 - item.ageDays / ageLimit * 0.5);
    const weight = Math.max(0.01, item.similarity / 100 * freshness * reliability);
    return { ...item, price, weight };
  });
  const raw = priced.map((item) => item.price);
  const q1 = sortedPercentile(raw, 0.25); const q3 = sortedPercentile(raw, 0.75);
  const median = sortedPercentile(raw, 0.5);
  const mad = median == null ? null : sortedPercentile(raw.map((price) => Math.abs(price - median)), 0.5);
  const iqr = q1 == null || q3 == null ? null : q3 - q1;
  const outlierIds = new Set<string>();
  if (raw.length >= 5 && q1 != null && q3 != null && median != null && mad != null) {
    for (const item of priced) {
      const iqrOutlier = item.price < q1 - 1.5 * iqr! || item.price > q3 + 1.5 * iqr!;
      const madOutlier = mad > 0 && Math.abs(item.price - median) / (1.4826 * mad) > 3.5;
      if (iqrOutlier || madOutlier) outlierIds.add(item.row.listingId);
    }
  }
  const kept = priced.filter((item) => !outlierIds.has(item.row.listingId));
  const weights = kept.reduce((sum, item) => sum + item.weight, 0);
  const squaredWeights = kept.reduce((sum, item) => sum + item.weight ** 2, 0);
  const effectiveN = squaredWeights ? weights ** 2 / squaredWeights : 0;
  const enough = effectiveN + 1e-9 >= MIN_EFFECTIVE_N;
  const bySource = new Map<string, typeof kept>();
  for (const item of kept) bySource.set(item.row.sourceKey, [...(bySource.get(item.row.sourceKey) ?? []), item]);
  const sourceQuality = [...bySource.entries()].map(([sourceKey, entries]) => {
    const scores = entries.map((x) => x.row.sourceReliability).filter((x): x is number => x != null);
    return { sourceKey, count: entries.length, configuredReliability: scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null };
  });
  const dataAge = kept.length ? kept.reduce((sum, item) => sum + item.ageDays, 0) / kept.length : null;
  const values = kept.map(({ price, weight }) => ({ price, weight }));
  return {
    status: enough ? "sufficient_data" : "insufficient_data",
    priceType: kind,
    sampleCount: rows.length,
    effectiveSampleSize: Math.round(effectiveN * 100) / 100,
    outlierCount: outlierIds.size,
    weightedMedian: enough ? weightedPercentile(values, 0.5) : null,
    weightedPercentiles: enough ? { p10: weightedPercentile(values, 0.1), p25: weightedPercentile(values, 0.25), p50: weightedPercentile(values, 0.5), p75: weightedPercentile(values, 0.75), p90: weightedPercentile(values, 0.9) } : null,
    priceDistribution: enough && kept.length ? { min: Math.min(...kept.map((x) => x.price)), max: Math.max(...kept.map((x) => x.price)), q1, q3, iqr, mad } : null,
    meanDataAgeDays: dataAge == null ? null : Math.round(dataAge * 10) / 10,
    sourceQuality,
    scoreExplanation: "Benzerlik puanı kriter uyumunu gösterir; istatistiksel tahmin güveni değildir."
  };
}

export function analyzeComparables(target: ComparableTarget, records: ComparableRecord[], now = new Date()) {
  const excluded: Array<{ listingId: string; reason: string }> = [];
  const unique = new Map<string, ComparableRecord>();
  for (const row of records) {
    const key = `${row.sourceId}:${row.sourceListingId}`;
    if (unique.has(key)) { excluded.push({ listingId: row.listingId, reason: "duplicate_source_listing_id" }); continue; }
    unique.set(key, row);
  }
  const eligible: ComparableRecord[] = [];
  for (const row of unique.values()) {
    if (row.validationState !== "source_verified" || !row.validationEvidence?.trim()) { excluded.push({ listingId: row.listingId, reason: "source_not_verified" }); continue; }
    if (row.sourceKind === "AUTHORIZED_API" && !row.sourceApproved) { excluded.push({ listingId: row.listingId, reason: "provider_contract_not_approved" }); continue; }
    if (row.currency !== "TRY") { excluded.push({ listingId: row.listingId, reason: "currency_not_try" }); continue; }
    if (row.variantId !== target.variantId) { excluded.push({ listingId: row.listingId, reason: "different_trim_or_technical_variant" }); continue; }
    if (!["active", "sold"].includes(row.listingState)) { excluded.push({ listingId: row.listingId, reason: "inactive_or_unknown_listing" }); continue; }
    eligible.push(row);
  }
  const analysis = (kind: "asking" | "realized_sale") => {
    const ageLimit = kind === "asking" ? 30 : 180;
    const pool = eligible.flatMap((row) => {
      if (kind === "asking" && row.listingState !== "active") { excluded.push({ listingId: row.listingId, reason: "not_an_active_asking_listing" }); return []; }
      if (kind === "realized_sale" && row.listingState !== "sold") { excluded.push({ listingId: row.listingId, reason: "not_a_sold_vehicle" }); return []; }
      if (kind === "realized_sale" && (row.realizedSalePrice == null || !row.realizedSaleAt)) { excluded.push({ listingId: row.listingId, reason: "realized_sale_price_or_date_missing" }); return []; }
      const anchor = kind === "asking" ? row.lastSeenAt : row.realizedSaleAt!;
      const ageDays = Math.max(0, (now.getTime() - anchor.getTime()) / DAY);
      if (ageDays > ageLimit) { excluded.push({ listingId: row.listingId, reason: kind === "asking" ? "stale_listing_over_30_days" : "sale_over_180_days" }); return []; }
      return [{ row, ageDays }];
    });
    let selected: Array<{ row: ComparableRecord; ageDays: number; similarity: number; similarityParts: Record<string, number> }> = [];
    let previousIds = new Set<string>();
    const expansion: Array<{ step: string; description: string; candidateCount: number; addedCount: number; effectiveSampleSize: number }> = [];
    for (const step of EXPANSIONS) {
      const found = pool.filter(({ row }) => {
        if (Math.abs(row.modelYear - target.modelYear) > step.year || Math.abs(row.mileage - target.mileage) > step.km) return false;
        if (step.sameCity && target.city && row.city?.toLocaleLowerCase("tr-TR") !== target.city.toLocaleLowerCase("tr-TR")) return false;
        if (step.exactDamage) {
          if (target.heavyDamageRecord != null && target.heavyDamageRecord !== row.heavyDamageRecord) return false;
          const targetParts = target.damageParts ?? {};
          if (Object.keys(targetParts).length && JSON.stringify(Object.entries(targetParts).sort()) !== JSON.stringify(Object.entries(row.damageParts).sort())) return false;
        }
        return true;
      }).map(({ row, ageDays }) => ({ row, ageDays, ...similarity(target, row, ageDays, ageLimit) }));
      const stats = summarize(found.map((x) => ({ row: x.row, ageDays: x.ageDays, similarity: x.value })), kind, ageLimit);
      const ids = new Set(found.map((x) => x.row.listingId));
      expansion.push({ step: step.id, description: step.description, candidateCount: found.length, addedCount: [...ids].filter((id) => !previousIds.has(id)).length, effectiveSampleSize: stats.effectiveSampleSize });
      previousIds = ids;
      selected = found.map((x) => ({ row: x.row, ageDays: x.ageDays, similarity: x.value, similarityParts: x.parts }));
      if (stats.status === "sufficient_data") break;
    }
    const stats = summarize(selected.map((x) => ({ row: x.row, ageDays: x.ageDays, similarity: x.similarity })), kind, ageLimit);
    const outliers = new Set<string>();
    if (stats.outlierCount) {
      const prices = selected.map((x) => kind === "asking" ? x.row.askingPrice : x.row.realizedSalePrice!).sort((a, b) => a - b);
      const q1 = sortedPercentile(prices, 0.25)!; const q3 = sortedPercentile(prices, 0.75)!; const med = sortedPercentile(prices, 0.5)!;
      const mad = sortedPercentile(prices.map((x) => Math.abs(x - med)), 0.5)!;
      for (const x of selected) { const p = kind === "asking" ? x.row.askingPrice : x.row.realizedSalePrice!; if (p < q1 - 1.5 * (q3 - q1) || p > q3 + 1.5 * (q3 - q1) || (mad > 0 && Math.abs(p - med) / (1.4826 * mad) > 3.5)) outliers.add(x.row.listingId); }
    }
    const fullMatches = selected.filter((x) => isFullMatch(target, x.row)).length;
    return {
      ...stats,
      fullMatches,
      approximateMatches: selected.length - fullMatches,
      excludedOutliers: [...outliers].map((listingId) => ({ listingId, reason: "iqr_or_mad_outlier" })),
      expansion,
      matches: selected.map((x) => ({ listingId: x.row.listingId, sourceKey: x.row.sourceKey, combinationId: x.row.combinationId, modelYear: x.row.modelYear, package: x.row.package, mileage: x.row.mileage, city: x.row.city, price: kind === "asking" ? x.row.askingPrice : x.row.realizedSalePrice, dataAgeDays: Math.round(x.ageDays * 10) / 10, similarityScore: x.similarity, similarityComponents: x.similarityParts, excludedAsOutlier: outliers.has(x.row.listingId) })),
      insufficientReason: stats.status === "sufficient_data" ? null : `Etkin örnek sayısı ${stats.effectiveSampleSize}; gerekli minimum ${MIN_EFFECTIVE_N}.`
    };
  };
  const askingListings = analysis("asking");
  const realizedSales = analysis("realized_sale");
  return {
    status: askingListings.status === "sufficient_data" || realizedSales.status === "sufficient_data" ? "analysis_available" : "insufficient_data",
    minimumEffectiveSample: MIN_EFFECTIVE_N,
    target: { combinationId: target.combinationId, brand: target.brand, series: target.series, package: target.package, modelYear: target.modelYear, engineSize: target.engineSize, enginePower: target.enginePower, fuelType: target.fuelType, transmission: target.transmission, bodyType: target.bodyType, mileage: target.mileage, city: target.city ?? null },
    matchingRules: { exactPackageAndTechnicalVariantRequired: true, packageRelaxation: false, askingMaxAgeDays: 30, realizedSaleMaxAgeDays: 180 },
    askingListings, realizedSales,
    exclusions: excluded.slice(0, 200), excludedRecordCount: excluded.length,
    generatedAt: now.toISOString()
  };
}
