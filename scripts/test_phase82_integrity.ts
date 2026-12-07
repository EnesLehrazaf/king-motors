import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { ConflictException, ForbiddenException } from "@nestjs/common";
import { getCatalogCombination, getCatalogVariant, vehicleCatalogSupportSnapshot, valuationDraftSchema } from "../packages/shared/src/index";
import { ApplicationsService } from "../apps/api/src/modules/applications/applications.service";
import { VerificationService } from "../apps/api/src/modules/verification/verification.service";
import { CommercialOffersService } from "../apps/api/src/modules/commercial-offers/commercial-offers.service";
import { commercialCostCategories } from "../apps/api/src/modules/commercial-offers/commercial-offer.engine";

const databaseUrl = new URL(process.env.PHASE82_TEST_DATABASE_URL ?? "");
assert.equal(databaseUrl.pathname, "/kingsauto_phase82_test", "tests must use the isolated phase82 database");
const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl.toString() } } });
const fixture = JSON.parse(execFileSync("node", ["scripts/build-valuation-smoke-payload.mjs"], { encoding: "utf8" }));
const baseDraft = valuationDraftSchema.parse({
  ...fixture,
  customer: { firstName: "Test", lastName: "Applicant", phone: "+905551112233", email: "test.phase82@example.invalid", city: "İstanbul" },
  consents: { kvkkNotice: true, offerContact: true, marketing: false }
});
const valuation = {
  marketLow: 800000, marketHigh: 900000, offerLow: 700000, offerHigh: 800000, quickSale: 650000,
  confidence: "unavailable", commercialOfferEligible: false, manualReviewRequired: true,
  manualReviewReasons: ["test_only"], commercialRisk: "manual-review-required",
  audit: { traceVersion: "isolated-test", requestFingerprint: "a".repeat(64), modelArtifactSha256: "b".repeat(64),
    catalogSupportSnapshotId: "isolated", catalogRevision: fixture.vehicle.catalogRevision, rawMl: { prediction: 850000, rangeLow: 800000, rangeHigh: 900000 },
    policies: { damage: { id: "test", version: "0", calibrationStatus: "uncalibrated" }, equipment: { id: "test", version: "0", calibrationStatus: "uncalibrated" } } }
};
const pricing = { estimate: async () => valuation };
const verification = new VerificationService(prisma as never);
const service = new ApplicationsService(prisma as never, pricing as never, verification);
const policies = new CommercialOffersService(prisma as never, {} as never, {} as never);
const makeKey = () => randomUUID();

async function expectConflict(promise: Promise<unknown>) {
  await assert.rejects(promise, (error: unknown) => error instanceof ConflictException && error.getStatus() === 409);
}

async function run() {
  const combination = getCatalogCombination(baseDraft.vehicle.catalogCombinationId);
  assert.ok(combination, "fixture uses a verified canonical combination");
  const variant = getCatalogVariant(combination.variantId);
  assert.ok(variant);
  await prisma.vehicleCatalogVariant.create({ data: {
    id: variant.id, catalogRevision: "phase82-isolated", brand: variant.brand, series: variant.series, label: variant.label,
    yearFrom: variant.yearFrom, yearTo: variant.yearTo, bodyType: variant.bodyType, fuelType: variant.fuelType,
    transmission: variant.transmission, engineSize: variant.engineSize, enginePower: variant.enginePower,
    drivetrain: variant.drivetrain, equipmentPackage: variant.equipmentPackage
  } });
  await prisma.vehicleCatalogCombination.create({ data: {
    id: combination.id, catalogRevision: "phase82-isolated", variantId: variant.id, modelYear: combination.modelYear,
    supportSnapshotId: vehicleCatalogSupportSnapshot.id, supportStatus: combination.support.status,
    modelFeatureMappingStatus: combination.support.modelFeatureMappingStatus, datasetRows: combination.support.datasetRows,
    trainingRows: combination.support.trainingRows
  } });
  const actor = await prisma.user.create({ data: {
    email: "phase82-test@example.invalid", passwordHash: "isolated-test-only", firstName: "Phase", lastName: "Eight"
  } });
  const draftInput = {
    policyKey: "phase82-version-race", segmentKey: combination.id,
    effectiveFrom: new Date(Date.now() + 60_000).toISOString(),
    parameters: {
      costs: commercialCostCategories.map((category) => ({ category, method: "unknown" })),
      targets: { targetNetProfit: "0", minimumAcceptableProfit: "0", targetProfitMarginBps: 0, targetCostReturnBps: 0, evidenceReference: "isolated-test" },
      inventory: { expectedDays: 1, annualCapitalRateBps: 0, evidenceReference: "isolated-test" },
      stress: { salePriceDeclineBps: 0, extraInventoryDays: 0, unexpectedRepairCost: "0", evidenceReference: "isolated-test" }
    }
  };
  const versionRace = await Promise.allSettled([
    policies.createDraft(draftInput, actor.id),
    policies.createDraft(draftInput, actor.id)
  ]);
  const createdVersions = await prisma.commercialPolicy.findMany({ where: { policyKey: draftInput.policyKey }, orderBy: { version: "asc" }, select: { version: true } });
  assert.equal(createdVersions.length, versionRace.filter((outcome) => outcome.status === "fulfilled").length);
  assert.ok(createdVersions.length >= 1);
  assert.equal(new Set(createdVersions.map((policy) => policy.version)).size, createdVersions.length, "concurrent drafts receive unique versions or a conflict");
  const versionConflict = versionRace.find((outcome) => outcome.status === "rejected");
  if (versionConflict) assert.ok(versionConflict.reason instanceof ConflictException && versionConflict.reason.getStatus() === 409);

  const calibrationEvidence = {
    evidenceReference: "isolated-test-only", datasetVersion: "test-set-v1", dataSha256: "c".repeat(64),
    evaluationReportSha256: "d".repeat(64), outOfTimeTestRows: 1, verifiedRealizedTransactions: 1,
    evaluatedAt: new Date().toISOString()
  };
  const now = new Date(Date.now() - 60_000);
  await prisma.commercialPolicy.create({ data: {
    policyKey: "phase82-existing-active", version: 1, segmentKey: combination.id, status: "active",
    effectiveFrom: now, parameters: draftInput.parameters, createdById: actor.id
  } });
  for (const policyKey of ["phase82-candidate-a", "phase82-candidate-b"]) {
    await prisma.commercialPolicy.create({ data: {
      policyKey, version: 1, segmentKey: combination.id, status: "approved", calibrationStatus: "verified",
      calibrationEvidence, effectiveFrom: now, parameters: draftInput.parameters,
      createdById: actor.id, approvedById: actor.id, approvedAt: now
    } });
  }
  const priorEngineFlag = process.env.COMMERCIAL_OFFER_ENGINE_ENABLED;
  process.env.COMMERCIAL_OFFER_ENGINE_ENABLED = "true";
  try {
    const activations = await Promise.allSettled([
      policies.activatePolicy("phase82-candidate-a", 1, actor.id),
      policies.activatePolicy("phase82-candidate-b", 1, actor.id)
    ]);
    assert.equal(activations.filter((outcome) => outcome.status === "fulfilled").length, 1, "only one concurrent policy activation commits");
    assert.equal(await prisma.commercialPolicy.count({ where: { segmentKey: combination.id, status: "active" } }), 1);
  } finally {
    if (priorEngineFlag === undefined) delete process.env.COMMERCIAL_OFFER_ENGINE_ENABLED;
    else process.env.COMMERCIAL_OFFER_ENGINE_ENABLED = priorEngineFlag;
  }
  const before = await prisma.customer.count();
  const key = makeKey();
  const [first, concurrent] = await Promise.all([service.create(baseDraft, key), service.create(baseDraft, key)]);
  assert.equal(first.applicationId, concurrent.applicationId, "simultaneous same-key submits replay one application");
  assert.equal(await prisma.customer.count(), before + 1);
  assert.equal(await prisma.customerApplication.count({ where: { idempotencyKey: key } }), 1);
  const replay = await service.create(baseDraft, key);
  assert.equal(replay.applicationId, first.applicationId, "retry returns the original application");

  const changed = { ...baseDraft, vehicle: { ...baseDraft.vehicle, mileage: baseDraft.vehicle.mileage + 1 } };
  await expectConflict(service.create(changed, key));

  const independentKey = makeKey();
  const otherCustomer = { ...baseDraft, customer: { ...baseDraft.customer, phone: "+905551112244", email: "other.phase82@example.invalid" } };
  const independent = await service.create(otherCustomer, independentKey);
  assert.notEqual(independent.applicationId, first.applicationId, "different contact scope cannot replay another application");

  const expiredKey = makeKey();
  const expired = await service.create(baseDraft, expiredKey);
  await prisma.customerApplication.update({ where: { id: expired.applicationId }, data: { idempotencyExpiresAt: new Date(Date.now() - 1000) } });
  await expectConflict(service.create(baseDraft, expiredKey));

  const beforeRollback = await prisma.customer.count();
  await assert.rejects(prisma.$transaction(async (tx) => {
    await tx.customer.create({ data: { firstName: "Rollback", lastName: "Only", phone: "+905550000000", city: "İstanbul" } });
    throw new Error("isolated rollback probe");
  }));
  assert.equal(await prisma.customer.count(), beforeRollback, "transaction rollback leaves no row");

  const guarded = await prisma.customer.create({ data: { firstName: "Offer", lastName: "Guard", phone: "+905551119999", city: "İstanbul" } });
  const application = await prisma.customerApplication.create({ data: { customerId: guarded.id } });
  await prisma.valuationResult.create({ data: {
    applicationId: application.id, marketLow: 1, marketHigh: 2, offerLow: 1, offerHigh: 2, quickSale: 1,
    confidence: "unavailable", explanation: "isolated test; no offer eligibility"
  } });
  await assert.rejects(service.addOffer(application.id, 1), (error: unknown) => error instanceof ForbiddenException && error.getStatus() === 403);
  assert.equal(await prisma.offer.count({ where: { applicationId: application.id } }), 0, "ineligible valuation produces no offer");

  const offerCustomer = await prisma.customer.create({ data: { firstName: "Concurrent", lastName: "Offer", phone: "+905551118888", city: "İstanbul" } });
  const offerApplication = await prisma.customerApplication.create({ data: { customerId: offerCustomer.id } });
  await prisma.valuationResult.create({ data: {
    applicationId: offerApplication.id, marketLow: 1, marketHigh: 2, offerLow: 1, offerHigh: 2, quickSale: 1,
    confidence: "unavailable", explanation: "isolated concurrency fixture", commercialOfferEligible: true
  } });
  const outcomes = await Promise.allSettled([service.addOffer(offerApplication.id, 100), service.addOffer(offerApplication.id, 200)]);
  assert.equal(outcomes.filter((outcome) => outcome.status === "fulfilled").length, 1, "one concurrent eligible offer is committed");
  assert.equal(await prisma.offer.count({ where: { applicationId: offerApplication.id } }), 1);
  console.log(JSON.stringify({ status: "PASS", isolatedDatabase: true, writes: "temporary test database only", cases: {
    same_key_replay: "PASS", simultaneous_same_key: "PASS", same_key_different_payload_409: "PASS",
    different_customer_scope: "PASS", expired_key_409: "PASS", transaction_rollback: "PASS",
    ineligible_offer_blocked: "PASS", concurrent_offer_single_commit: "PASS",
    concurrent_policy_version_creation: "PASS", concurrent_policy_activation_single_active: "PASS"
  } }));
}

run().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
}).finally(async () => prisma.$disconnect());
