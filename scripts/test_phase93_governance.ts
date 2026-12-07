import "dotenv/config";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { ConflictException } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";
import { AdminService } from "../apps/api/src/modules/admin/admin.service";
import { CommercialOffersService } from "../apps/api/src/modules/commercial-offers/commercial-offers.service";
import { commercialCostCategories } from "../apps/api/src/modules/commercial-offers/commercial-offer.engine";

const databaseName = "kingsauto_phase93_governance_test";
const sourceUrl = new URL(process.env.DATABASE_URL ?? "");
assert.equal(sourceUrl.hostname, "localhost"); assert.equal(sourceUrl.port, "5433"); assert.equal(sourceUrl.pathname, "/kingsauto");
const root = new PrismaClient(); let created = false;
function expect409(promise: Promise<unknown>) { return assert.rejects(promise, (error: { getStatus?: () => number }) => error.getStatus?.() === 409); }

async function main() {
  const exists = await root.$queryRaw<Array<{ exists: boolean }>>`SELECT EXISTS(SELECT 1 FROM pg_database WHERE datname = ${databaseName}) AS exists`;
  assert.equal(exists[0]?.exists, false, "Refusing to touch an existing database.");
  await root.$executeRawUnsafe(`CREATE DATABASE "${databaseName}"`); created = true;
  const testUrl = new URL(sourceUrl); testUrl.pathname = `/${databaseName}`;
  const migration = spawnSync("./node_modules/.bin/prisma", ["migrate", "deploy"], { env: { ...process.env, DATABASE_URL: testUrl.toString() }, stdio: "ignore" });
  if (migration.status !== 0) throw new Error("Isolated Phase 9.3 migrations failed.");
  const db = new PrismaClient({ datasources: { db: { url: testUrl.toString() } } });
  try {
    const ownerRole = await db.role.create({ data: { name: "OWNER" } });
    const managerRole = await db.role.create({ data: { name: "MANAGER" } });
    const owner = await db.user.create({ data: { email: "catalog-owner@example.invalid", passwordHash: "isolated", firstName: "Catalog", lastName: "Owner" } });
    const reviewer = await db.user.create({ data: { email: "catalog-reviewer@example.invalid", passwordHash: "isolated", firstName: "Catalog", lastName: "Reviewer" } });
    await db.userRole.createMany({ data: [{ userId: owner.id, roleId: ownerRole.id }, { userId: reviewer.id, roleId: managerRole.id }] });
    const variant = await db.vehicleCatalogVariant.create({ data: {
      id: "phase93-fixture-variant", catalogRevision: "phase93-isolated-r1", brand: "Fixture", series: "Fixture-series", label: "Fixture trim", yearFrom: 2020,
      bodyType: "Sedan", fuelType: "Benzin", transmission: "Manuel", engineSize: "1.0", enginePower: "100", drivetrain: "Önden", equipmentPackage: "Fixture"
    } });
    const combination = await db.vehicleCatalogCombination.create({ data: {
      id: "phase93-fixture-combination", catalogRevision: "phase93-isolated-r1", variantId: variant.id, modelYear: 2021,
      supportSnapshotId: "phase93-support-fixture", supportStatus: "limited", modelFeatureMappingStatus: "mapped", datasetRows: 1, trainingRows: 1
    } });
    const request = { ip: "127.0.0.1" } as never;
    const admin = new AdminService(db as never);
    const initialVariant = await db.vehicleCatalogVariant.findUniqueOrThrow({ where: { id: variant.id } });
    const draft = await admin.createCatalogProposal({ targetKind: "variant", targetId: variant.id, evidenceSource: "isolated-test-fixture", evidenceReference: "fixture-proof-1", proposedChange: { label: "Fixture verified trim" } }, owner.id, request);
    assert.equal(draft.status, "draft");
    await admin.updateCatalogProposal(draft.id, { expectedRevision: 1, evidenceSource: "isolated-test-fixture", evidenceReference: "fixture-proof-2", proposedChange: { label: "Fixture reviewed trim" } }, owner.id, request);
    await admin.transitionCatalogProposal(draft.id, "submit", owner.id, request);
    await expect409(admin.updateCatalogProposal(draft.id, { expectedRevision: 2, evidenceSource: "fixture", evidenceReference: "fixture-proof-3", proposedChange: { label: "No edit after submit" } }, owner.id, request));
    const approved = await admin.transitionCatalogProposal(draft.id, "approve", reviewer.id, request);
    assert.equal(approved.status, "approved_pending_sync");
    assert.deepEqual(await db.vehicleCatalogVariant.findUniqueOrThrow({ where: { id: variant.id } }), initialVariant, "Proposal approval must not change active catalog rows.");
    const rejectedDraft = await admin.createCatalogProposal({ targetKind: "combination", targetId: combination.id, evidenceSource: "isolated-test-fixture", evidenceReference: "fixture-proof-reject", proposedChange: { modelYear: 2022 } }, owner.id, request);
    await admin.transitionCatalogProposal(rejectedDraft.id, "submit", owner.id, request);
    assert.equal((await admin.transitionCatalogProposal(rejectedDraft.id, "reject", reviewer.id, request)).status, "rejected");
    const equipmentDraft = await admin.createCatalogProposal({ targetKind: "equipment", targetId: `${combination.id}|sunroof`, evidenceSource: "isolated-test-fixture", evidenceReference: "fixture-equipment-proof", proposedChange: { kind: "optional" } }, owner.id, request);
    await admin.transitionCatalogProposal(equipmentDraft.id, "submit", owner.id, request);
    assert.equal((await admin.transitionCatalogProposal(equipmentDraft.id, "approve", reviewer.id, request)).status, "approved_pending_sync");
    assert.equal(await db.vehicleEquipmentFitment.count({ where: { combinationId: combination.id } }), 0, "Equipment approval must not change active fitment rows.");
    const racingDraft = await admin.createCatalogProposal({ targetKind: "variant", targetId: variant.id, evidenceSource: "isolated-test-fixture", evidenceReference: "fixture-proof-race", proposedChange: { label: "Race fixture" } }, owner.id, request);
    await admin.transitionCatalogProposal(racingDraft.id, "submit", owner.id, request);
    const reviewRace = await Promise.allSettled([admin.transitionCatalogProposal(racingDraft.id, "approve", reviewer.id, request), admin.transitionCatalogProposal(racingDraft.id, "reject", reviewer.id, request)]);
    assert.equal(reviewRace.filter((item) => item.status === "fulfilled").length, 1, "Only one concurrent review transition may win.");
    assert.ok(reviewRace.some((item) => item.status === "rejected" && item.reason instanceof ConflictException && item.reason.getStatus() === 409));

    const policies = new CommercialOffersService(db as never, {} as never, {} as never);
    const policyInput = {
      policyKey: "phase93-draft", segmentKey: combination.id, effectiveFrom: new Date(Date.now() + 60_000).toISOString(), effectiveTo: null,
      parameters: {
        costs: commercialCostCategories.map((category) => ({ category, method: "unknown" })),
        targets: { targetNetProfit: "0", minimumAcceptableProfit: "0", targetProfitMarginBps: 0, targetCostReturnBps: 0, evidenceReference: "isolated-test" },
        inventory: { expectedDays: 1, annualCapitalRateBps: 0, evidenceReference: "isolated-test" },
        stress: { salePriceDeclineBps: 0, extraInventoryDays: 0, unexpectedRepairCost: "0", evidenceReference: "isolated-test" }
      }
    };
    const policy = await policies.createDraft(policyInput, owner.id);
    const updatedPolicy = await policies.updateDraft(policy.policyKey, policy.version, policyInput, 1, owner.id);
    assert.equal(updatedPolicy.draftRevision, 2);
    assert.equal(updatedPolicy.calibrationStatus, "unverified");
    const editRace = await Promise.allSettled([
      policies.updateDraft(policy.policyKey, policy.version, policyInput, 2, owner.id),
      policies.updateDraft(policy.policyKey, policy.version, policyInput, 2, owner.id)
    ]);
    assert.equal(editRace.filter((item) => item.status === "fulfilled").length, 1, "Only one concurrent draft edit may win for a revision.");
    assert.ok(editRace.some((item) => item.status === "rejected" && item.reason instanceof ConflictException && item.reason.getStatus() === 409));
    await expect409(policies.updateDraft(policy.policyKey, policy.version, policyInput, 1, owner.id));
    await expect409(policies.approvePolicy(policy.policyKey, policy.version, reviewer.id));
    await expect409(policies.activatePolicy(policy.policyKey, policy.version, owner.id));
    assert.ok(await db.auditLog.count({ where: { entityType: "CatalogChangeProposal" } }) >= 7);
    assert.ok(await db.commercialPolicyEvent.count({ where: { policyId: policy.id, action: "draft.edited" } }) >= 2);
    console.log("PASS: isolated variant/year/equipment proposal review, stale and concurrent conflicts, unchanged active catalog/fitments, and commercial-policy draft revision/calibration gates.");
  } finally { await db.$disconnect(); }
}

async function run() {
  try { await main(); }
  catch (error) { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; }
  finally {
    await root.$disconnect();
    if (created) {
      const cleanup = new PrismaClient(); await cleanup.$executeRawUnsafe(`DROP DATABASE "${databaseName}" WITH (FORCE)`); await cleanup.$disconnect();
      console.log("PASS: only the temporary Phase 9.3 test database was removed.");
    }
  }
}
void run();
