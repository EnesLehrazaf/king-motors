import assert from "node:assert/strict";
import { ApplicationsController } from "../apps/api/src/modules/applications/applications.controller";
import { ApplicationsService } from "../apps/api/src/modules/applications/applications.service";
import { preliminaryValuationWarning, PricingService } from "../apps/api/src/modules/pricing/pricing.service";
import {
  vehicleCatalogCombinations,
  vehicleCatalogSupportSnapshot,
  vehicleCatalogRevision,
  vehicleCatalogVariants,
  vehiclePartKeys,
  damageSchema,
  type DirectValuationInput,
  type Equipment,
  type VehiclePartKey
} from "@kingsauto/shared";

async function main() {
const variant = vehicleCatalogVariants.find((item) => item.brand === "Fiat" && item.series === "Egea" && item.label === "1.4 Fire Lounge");
assert.ok(variant, "2021 Fiat Egea 1.4 Fire Lounge catalog variant exists");
const combination = vehicleCatalogCombinations.find((item) => item.variantId === variant.id && item.modelYear === 2021);
assert.ok(combination, "2021 Fiat Egea 1.4 Fire Lounge catalog combination exists");
const fakeCombination = {
  id: combination.id,
  supportSnapshotId: vehicleCatalogSupportSnapshot.id,
  catalogRevision: vehicleCatalogRevision,
  supportStatus: "supported" as "supported" | "limited" | "sparse" | "unavailable" | "ambiguous",
  datasetRows: 100,
  trainingRows: 100,
  modelFeatureMappingStatus: "mapped" as "mapped" | "ambiguous" | "not-modeled",
  variant
};

const fitments = new Map<Equipment, "standard" | "optional" | "unverified">();
const catalog = {
  validateSelection: async () => fakeCombination,
  inspectEquipmentFitments: async (_id: string, keys: Equipment[]) => keys.map((key) => ({ key, fitment: fitments.get(key) ?? "unverified" }))
} as never;
const service = new PricingService(catalog);

const baseVehicle = {
  catalogRevision: vehicleCatalogRevision,
  catalogCombinationId: combination.id,
  brand: variant.brand,
  model: variant.series,
  modelYear: 2021,
  bodyType: variant.bodyType,
  fuelType: variant.fuelType,
  transmission: variant.transmission,
  engineSize: variant.engineSize,
  enginePower: variant.enginePower,
  drivetrain: variant.drivetrain,
  trimPackage: variant.label,
  mileage: 155000,
  color: "Beyaz",
  city: "İstanbul"
} as const;
const baseDamage = {
  tramerStatus: "none" as const,
  tramerAmount: 0 as number | null,
  heavyDamageRecord: false,
  authorizedServiceHistory: false,
  spareKey: true,
  commercialUseHistory: false,
  smoking: false
};
const allOriginal = Object.fromEntries(vehiclePartKeys.map((key) => [key, "original"])) as Record<VehiclePartKey, "original">;

let lastPayload: Record<string, unknown> | undefined;
const originalFetch = globalThis.fetch;
globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
  lastPayload = JSON.parse(String(init?.body)) as Record<string, unknown>;
  return new Response(JSON.stringify({
    catalogCombinationId: combination.id,
    catalogRevision: vehicleCatalogRevision,
    support: {
      snapshotId: vehicleCatalogSupportSnapshot.id,
      status: fakeCombination.supportStatus,
      datasetRows: fakeCombination.datasetRows,
      trainingRows: fakeCombination.trainingRows
    },
    modelArtifactSha256: "a".repeat(64),
    prediction: 1_000_000,
    range_low: 800_000,
    range_high: 1_200_000
  }), { status: 200, headers: { "Content-Type": "application/json" } });
}) as typeof fetch;

const makeDraft = (overrides: Partial<DirectValuationInput> = {}): DirectValuationInput => ({
  vehicle: { ...baseVehicle },
  damage: { ...baseDamage },
  parts: { ...allOriginal },
  equipment: [],
  ...overrides
});
const run = (draft: DirectValuationInput) => service.estimate(draft);

try {
  assert.equal(damageSchema.safeParse({ ...baseDamage, tramerStatus: "unknown", tramerAmount: null }).success, true, "unknown tramer is represented by null");
  assert.equal(damageSchema.safeParse({ ...baseDamage, tramerStatus: "unknown", tramerAmount: 0 }).success, false, "unknown tramer cannot be converted to zero");
  assert.equal(damageSchema.safeParse({ ...baseDamage, tramerStatus: "present", tramerAmount: null }).success, false, "present tramer requires an amount");
  assert.equal(damageSchema.safeParse({ ...baseDamage, tramerStatus: "present", tramerAmount: 25000 }).success, true);
  const clean = await run(makeDraft());
  assert.equal(clean.marketLow, 950000, "sufficient support uses center minus five percent, rounded to the nearest thousand");
  assert.equal(clean.marketHigh, 1050000, "sufficient support uses center plus five percent, rounded to the nearest thousand");
  assert.deepEqual(clean.audit.rawMl, { prediction: 1_000_000, rangeLow: 800_000, rangeHigh: 1_200_000 }, "the raw prediction and original ML interval remain unchanged in the trace");
  assert.deepEqual(clean.audit.displayBand, {
    policy: "supported-centered-10-percent",
    lowerFactor: 0.95,
    upperFactor: 1.05,
    verifiedConfidenceInterval: false
  });
  assert.equal(clean.audit.damage.parts.length, 17);
  assert.equal(clean.audit.damage.tramerKnowledge, "known");
  assert.equal(clean.audit.appliedAdjustments.length, 0);
  assert.equal(clean.quickSale, 840000, "quick-sale result uses the unchanged 0.84 base factor without a sale-urgency adjustment");
  assert.equal(Object.hasOwn(clean.audit.commercialDerivation, "urgencyAdjustment"), false, "pricing trace no longer records a customer urgency adjustment");
  assert.equal(clean.commercialOfferEligible, false, "uncalibrated policies must not enable commercial offers");

  const unknownTramer = await run(makeDraft({ damage: { ...baseDamage, tramerStatus: "unknown", tramerAmount: null } }));
  assert.equal(unknownTramer.audit.damage.tramerKnowledge, "unknown");
  assert.ok(unknownTramer.manualReviewReasons.includes("tramer_amount_unknown"));
  assert.equal((lastPayload?.tramer as unknown), null, "unknown tramer must reach ML as null, never zero");

  const scenarios = [
    ["hasarsız", "original"],
    ["lokal boyalı", "localPaint"],
    ["boyalı", "painted"],
    ["değişen", "replaced"],
    ["hasarlı", "damaged"],
    ["belirsiz", "unknown"]
  ] as const;
  for (const [label, condition] of scenarios) {
    const parts = { ...allOriginal, leftFrontDoor: condition };
    const result = await run(makeDraft({ parts }));
    assert.equal(result.audit.damage.parts.find((part) => part.key === "leftFrontDoor")?.condition, condition, label);
    assert.equal(result.audit.appliedAdjustments.length, 0, `${label}: no extra backend adjustment`);
  }

  const heavy = await run(makeDraft({ damage: { ...baseDamage, heavyDamageRecord: true } }));
  assert.equal(heavy.audit.policies.damage.multiplierApplied, 0.82);
  assert.equal(heavy.marketLow, 779000, "the existing heavy-damage factor adjusts the center once before the display band");
  assert.equal(heavy.marketHigh, 861000, "the display band is centered on the once-adjusted prediction");
  assert.deepEqual(heavy.audit.rawMl, { prediction: 1_000_000, rangeLow: 800_000, rangeHigh: 1_200_000 }, "heavy-damage policy does not overwrite raw ML values in the trace");
  assert.equal(heavy.audit.appliedAdjustments.length, 1, "heavy damage is recorded once in the backend adjustment chain");
  assert.deepEqual(heavy.audit.policies.damage.appliedTo, ["prediction", "rangeLow", "rangeHigh"]);
  assert.equal(heavy.audit.commercialDerivation.offerLow, heavy.offerLow);
  assert.equal(heavy.audit.finalEstimate.marketLow, heavy.marketLow);

  fakeCombination.supportStatus = "sparse";
  fakeCombination.datasetRows = 1;
  fakeCombination.trainingRows = 1;
  const sparse = await run(makeDraft());
  assert.equal(sparse.marketLow, 900000, "sparse support keeps the existing adjusted ML lower bound");
  assert.equal(sparse.marketHigh, 1100000, "sparse support keeps the existing adjusted ML upper bound");
  assert.equal(sparse.audit.displayBand.policy, "sparse-centered-20-percent", "sparse support gets its separate display-only policy");
  assert.match(preliminaryValuationWarning(sparse), /1 kayıtlık seyrek desteğe/);
  assert.match(preliminaryValuationWarning(sparse), /doğrulanmış güven aralığı değildir/);
  assert.equal(sparse.audit.displayBand.verifiedConfidenceInterval, false);
  fakeCombination.supportStatus = "supported";
  fakeCombination.datasetRows = 100;
  fakeCombination.trainingRows = 100;
  const structural = await run(makeDraft({ parts: { ...allOriginal, leftRockerPanel: "damaged" } }));
  assert.ok(structural.manualReviewReasons.includes("structural_or_structural_adjacent_part_condition"));

  const knownZero = await run(makeDraft({ damage: { ...baseDamage, tramerStatus: "none", tramerAmount: 0 } }));
  const known25k = await run(makeDraft({ damage: { ...baseDamage, tramerStatus: "present", tramerAmount: 25000 } }));
  assert.equal((lastPayload?.tramer as unknown), 25000);
  assert.notEqual(knownZero.audit.damage.tramerKnowledge, unknownTramer.audit.damage.tramerKnowledge);

  for (const fitment of ["standard", "optional", "unverified"] as const) {
    fitments.set("sunroof", fitment);
    const result = await run(makeDraft({ equipment: ["sunroof"] }));
    assert.equal(result.audit.equipment.selections[0]?.fitment, fitment);
    assert.equal(result.audit.equipment.adjustmentApplied, 0, `${fitment} equipment price remains uncalibrated`);
  }
  fitments.clear();

  const repeatA = await run(makeDraft());
  const repeatB = await run(makeDraft());
  assert.equal(repeatA.audit.requestFingerprint, repeatB.audit.requestFingerprint, "same request and policy versions reproduce the same fingerprint");
  assert.equal(knownZero.marketLow, known25k.marketLow, "this isolated test ML stub keeps price fixed; tramer distinction is in the request trace");

  const accessController = new ApplicationsController(
    { reviewValuation: async () => ({ approved: true }) } as never,
    { requireUser: async () => ({ id: "sales-user", roles: ["SALES_REP"] }) } as never
  );
  await assert.rejects(
    accessController.reviewValuation("application-id", { evidence: "Ekspertiz raporu incelendi" }, {} as never),
    (error: unknown) => typeof error === "object" && error !== null && "getStatus" in error && (error as { getStatus: () => number }).getStatus() === 403,
    "low-privilege users must receive HTTP 403 for review approval"
  );

  let offerCreated = false;
  const offerTransaction = {
    customerApplication: {
      findUnique: async () => ({
        status: "new",
        valuation: { commercialOfferEligible: false, manualReviewRequired: true, reviewedAt: new Date() }
      }),
      update: async () => ({})
    },
    offer: { create: async () => { offerCreated = true; return {}; } },
    auditLog: { create: async () => ({}) }
  };
  const applications = new ApplicationsService({
    ...offerTransaction,
    $transaction: async (callback: (tx: typeof offerTransaction) => Promise<unknown>) => callback(offerTransaction)
  } as never, {} as never, {} as never);
  await assert.rejects(
    applications.addOffer("application-id", 500_000),
    (error: unknown) => typeof error === "object" && error !== null && "getStatus" in error && (error as { getStatus: () => number }).getStatus() === 403,
    "manual review must not turn an uncalibrated, ineligible valuation into a commercial offer"
  );
  assert.equal(offerCreated, false, "no offer record may be created after manual review when policy eligibility is false");
  console.log("Supported 10% display band, sparse-support fallback, raw ML trace, damage policy, and commercial-offer lock: PASS");
} finally {
  globalThis.fetch = originalFetch;
}
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
