import "dotenv/config";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { ForbiddenException, UnprocessableEntityException } from "@nestjs/common";
import { getCatalogCombination, getCatalogVariant, vehicleCatalogSupportSnapshot, valuationDraftSchema } from "../packages/shared/src/index";
import { ApplicationsService, applicationReferenceForId } from "../apps/api/src/modules/applications/applications.service";
import { ApplicationsController } from "../apps/api/src/modules/applications/applications.controller";
import { PricingController } from "../apps/api/src/modules/pricing/pricing.controller";

const testDatabaseName = "kingsauto_phase961_application_test";
const sourceUrl = new URL(process.env.DATABASE_URL ?? "");
assert.equal(sourceUrl.hostname, "localhost", "test runner only permits the local PostgreSQL host");
assert.equal(sourceUrl.port, "5433", "test runner only permits the local PostgreSQL port");
assert.equal(sourceUrl.pathname, "/kingsauto", "test runner must derive the isolated DB from the Kings Auto database URL");
const smokeBuilderSource = readFileSync("scripts/build-valuation-smoke-payload.mjs", "utf8");
assert.match(smokeBuilderSource, /vehicleCatalogCombinations[\s\S]*vehicleCatalogVariants/, "smoke payload must use the workspace canonical catalog");
assert.doesNotMatch(smokeBuilderSource, /\bfetch\s*\(|process\.env\.API_URL/, "smoke payload must not read the live API/catalog pointer");

const admin = new PrismaClient();
let createdTestDatabase = false;

function run(command: string, args: string[], env: NodeJS.ProcessEnv) {
  const result = spawnSync(command, args, { stdio: "inherit", env });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${args[0]} exited with status ${result.status}`);
}

function makeDraft(catalogCombinationId: string) {
  const fixture = JSON.parse(execFileSync("node", ["scripts/build-valuation-smoke-payload.mjs"], { encoding: "utf8" }));
  return valuationDraftSchema.parse({
    ...fixture,
    vehicle: { ...fixture.vehicle, catalogCombinationId },
    customer: {
      firstName: "Phase",
      lastName: "NineSixOne",
      phone: "+905551234567",
      city: "İstanbul"
    },
    consents: { kvkkNotice: true, offerContact: true, marketing: false }
  });
}

async function main() {
  try {
    const existing = await admin.$queryRaw<Array<{ exists: boolean }>>`
      SELECT EXISTS(SELECT 1 FROM pg_database WHERE datname = ${testDatabaseName}) AS exists
    `;
    assert.equal(existing[0]?.exists, false, `refusing to alter existing test database ${testDatabaseName}`);
    await admin.$executeRawUnsafe(`CREATE DATABASE "${testDatabaseName}"`);
    createdTestDatabase = true;

    const testUrl = new URL(sourceUrl);
    testUrl.pathname = `/${testDatabaseName}`;
    const testEnv = { ...process.env, DATABASE_URL: testUrl.toString() };
    run("./node_modules/.bin/prisma", ["migrate", "deploy"], testEnv);

    const db = new PrismaClient({ datasources: { db: { url: testUrl.toString() } } });
    const previousSecret = process.env.SESSION_SECRET;
    process.env.SESSION_SECRET = previousSecret || "phase961-isolated-test-session-secret-000000000000";
    try {
      const fixture = JSON.parse(execFileSync("node", ["scripts/build-valuation-smoke-payload.mjs"], { encoding: "utf8" }));
      const combination = getCatalogCombination(fixture.vehicle.catalogCombinationId);
      assert.ok(combination, "isolated fixture references a canonical catalog combination");
      const variant = getCatalogVariant(combination.variantId);
      assert.ok(variant);

      await db.vehicleCatalogVariant.create({ data: {
        id: variant.id, catalogRevision: fixture.vehicle.catalogRevision, brand: variant.brand, series: variant.series,
        label: variant.label, yearFrom: variant.yearFrom, yearTo: variant.yearTo, bodyType: variant.bodyType,
        fuelType: variant.fuelType, transmission: variant.transmission, engineSize: variant.engineSize,
        enginePower: variant.enginePower, drivetrain: variant.drivetrain, equipmentPackage: variant.equipmentPackage
      } });
      await db.vehicleCatalogCombination.create({ data: {
        id: combination.id, catalogRevision: fixture.vehicle.catalogRevision, variantId: variant.id,
        modelYear: combination.modelYear, supportSnapshotId: vehicleCatalogSupportSnapshot.id,
        supportStatus: combination.support.status, modelFeatureMappingStatus: combination.support.modelFeatureMappingStatus,
        datasetRows: combination.support.datasetRows, trainingRows: combination.support.trainingRows
      } });

      const valuation = {
        marketLow: 800000, marketHigh: 900000, offerLow: 700000, offerHigh: 800000, quickSale: 650000,
        confidence: "unavailable", commercialOfferEligible: false, manualReviewRequired: true,
        manualReviewReasons: ["test_only"], commercialRisk: "manual-review-required",
        audit: {
          traceVersion: "phase961-test", requestFingerprint: "a".repeat(64), modelArtifactSha256: "b".repeat(64),
          catalogSupportSnapshotId: vehicleCatalogSupportSnapshot.id, catalogRevision: fixture.vehicle.catalogRevision,
          rawMl: { prediction: 850000, rangeLow: 800000, rangeHigh: 900000 },
          policies: {
            damage: { id: "test-damage", version: "1", calibrationStatus: "uncalibrated" },
            equipment: { id: "test-equipment", version: "1", calibrationStatus: "uncalibrated" }
          }
        }
      };
      const service = new ApplicationsService(db as never, { estimate: async () => valuation } as never);
      const draft = makeDraft(combination.id);
      assert.equal(Object.hasOwn(draft.customer, "email"), false, "application validation no longer requires or retains email");
      assert.equal(Object.hasOwn(draft.customer, "note"), false, "application validation no longer accepts the removed note field");
      assert.equal(Object.hasOwn(draft.customer, "preferredCallTime"), false, "application validation no longer accepts preferred call time");
      assert.equal(["ownerIsSeller", "tradeIn", "saleTiming"].some((key) => Object.hasOwn(draft.vehicle, key)), false, "vehicle validation no longer accepts the removed form fields");
      assert.equal(valuationDraftSchema.safeParse({ ...draft, customer: { ...draft.customer, phone: "" } }).success, false, "phone remains required for application submission");
      const idempotencyKey = randomUUID();
      const customerApi = new ApplicationsController(service, { requireUser: async () => ({ id: "sales-test", roles: ["SALES_REP"] }) } as never);
      const directPricingApi = new PricingController({ estimate: async () => valuation } as never);
      await assert.rejects(directPricingApi.estimate(draft), (error: unknown) => error instanceof UnprocessableEntityException,
        "direct customer pricing endpoint rejects manual-review numeric values");
      const before = {
        customers: await db.customer.count(),
        applications: await db.customerApplication.count(),
        vehicles: await db.vehicle.count(),
        valuations: await db.valuationResult.count()
      };

      const [first, duplicate] = await Promise.all([
        customerApi.create(draft, idempotencyKey),
        customerApi.create(draft, idempotencyKey)
      ]);
      assert.equal(first.valuation, null, "manual-review internal price range is absent from the customer POST response");
      assert.equal(first.manualReviewRequired, true, "customer receives the manual-review flag without numeric estimate");
      assert.equal(duplicate.valuation, null, "idempotent replay also redacts the internal estimate");
      assert.equal(first.applicationId, duplicate.applicationId, "simultaneous same-key requests replay one saved application");
      assert.equal(first.reference, applicationReferenceForId(first.applicationId), "reference is backend-derived from persistent DB id");
      assert.notEqual(applicationReferenceForId("cuid-test-a"), applicationReferenceForId("cuid-test-b"), "different persistent ids produce different references");
      assert.equal(new Set([first.reference, applicationReferenceForId(duplicate.applicationId)]).size, 1);
      assert.equal(await db.customer.count(), before.customers + 1);
      assert.equal(await db.customerApplication.count(), before.applications + 1);
      assert.equal(await db.vehicle.count(), before.vehicles + 1);
      assert.equal(await db.valuationResult.count(), before.valuations + 1);
      assert.equal(await db.contactVerification.count(), 0, "saving does not require or create phone/email verification");
      const persistedApplication = await db.customerApplication.findUniqueOrThrow({ where: { id: first.applicationId }, include: { valuation: true } });
      assert.equal(persistedApplication.manualReviewRequired, true, "application record carries the estimate's manual-review status");
      assert.equal(persistedApplication.valuation?.manualReviewRequired, true);
      assert.equal(Number(persistedApplication.valuation?.marketLow), 800000, "internal valuation remains available in protected storage");
      assert.equal(persistedApplication.valuation?.commercialOfferEligible, false, "commercial eligibility remains false");

      const detail = await service.detail(first.applicationId);
      assert.equal(detail.reference, first.reference);
      assert.equal(detail.vehicle?.applicationId, first.applicationId);
      assert.equal(detail.valuation?.applicationId, first.applicationId);
      assert.equal(detail.status, "new");
      assert.equal(detail.assignedUserId, null, "record is not represented as assigned before an actual assignment");
      assert.equal(detail.customer.phoneVerifiedAt, null);
      assert.equal(detail.customer.emailVerifiedAt, null);
      assert.equal(detail.customer.email, null, "new applications do not fabricate or require an email address");
      assert.equal(detail.customer.note, null, "new customer submissions do not persist the removed note field");

      const listed = await service.list({ page: 1, pageSize: 25 });
      assert.ok(listed.items.some((item) => item.id === first.applicationId && item.reference === first.reference), "admin application list includes the saved record and reference");

      await db.role.upsert({ where: { name: "SALES_REP" }, update: {}, create: { name: "SALES_REP" } });
      const sales = await db.user.create({ data: { email: "phase9743-sales@example.invalid", passwordHash: "isolated-only", firstName: "Test", lastName: "Sales", roles: { create: { role: { connect: { name: "SALES_REP" } } } } } });
      await service.assign(first.applicationId, sales.id, sales.id);
      const salesController = new ApplicationsController(service as never, { requireUser: async () => ({ id: sales.id, roles: ["SALES_REP"] }) } as never);
      const salesList = await salesController.list({} as never, {});
      const salesRow = salesList.items.find((item) => item.id === first.applicationId);
      assert.ok(salesRow?.manualReviewRequired, "sales panel still identifies an expert-review case");
      assert.equal(salesRow?.valuation, null, "sales role cannot read unverified internal estimate from list API");
      const salesDetail = await salesController.detail(first.applicationId, {} as never);
      assert.equal(salesDetail.manualReviewRequired, true);
      assert.equal(salesDetail.valuation, null, "sales role cannot read unverified estimate or trace from detail API");
      const ownerController = new ApplicationsController(service as never, { requireUser: async () => ({ id: sales.id, roles: ["OWNER"] }) } as never);
      const ownerDetail = await ownerController.detail(first.applicationId, {} as never);
      assert.equal(Number(ownerDetail.valuation?.marketLow), 800000, "authorized OWNER sees the internal estimate in admin detail");

      await assert.rejects(service.addOffer(first.applicationId, 100000), (error: unknown) => error instanceof ForbiddenException);
      assert.equal(await db.offer.count({ where: { applicationId: first.applicationId } }), 0, "ineligible commercial offer remains blocked");

      const countsBeforeFailure = {
        customers: await db.customer.count(),
        applications: await db.customerApplication.count(),
        vehicles: await db.vehicle.count(),
        valuations: await db.valuationResult.count()
      };
      const invalidDraft = makeDraft(`veh_${"f".repeat(24)}`);
      await assert.rejects(service.create(invalidDraft, randomUUID()), "invalid catalog FK must fail the DB transaction");
      assert.deepEqual({
        customers: await db.customer.count(),
        applications: await db.customerApplication.count(),
        vehicles: await db.vehicle.count(),
        valuations: await db.valuationResult.count()
      }, countsBeforeFailure, "failed DB transaction rolls back all lead, vehicle, and valuation rows");

      const wizard = readFileSync("apps/web/src/features/valuation/ValuationWizard.tsx", "utf8");
      const submitStart = wizard.indexOf("async function submit() {");
      const submitEnd = wizard.indexOf("const canContinue", submitStart);
      const submitSource = wizard.slice(submitStart, submitEnd);
      assert.ok(submitSource.includes("await createApplication("), "completion flow awaits persisted application API");
      assert.ok(submitSource.indexOf("await createApplication(") < submitSource.indexOf("setStep(5)"), "success screen follows successful API response only");
      assert.ok(submitSource.includes("setApplicationReference(response.reference)"), "UI uses backend reference");
      assert.doesNotMatch(wizard, /direct-\$\{Date\.now\(\)\}|createDisplayReference/, "temporary direct IDs and client checksum refs are removed");
      assert.doesNotMatch(wizard, /Otomatik ticari teklif oluşturulmadı/, "rejected customer phrase is removed");
      const completionPanel = wizard.slice(wizard.indexOf("function CompletionPanel"), wizard.indexOf("function ResultPill"));
      assert.ok(completionPanel.length > 0, "customer completion panel exists");
      assert.doesNotMatch(completionPanel, /supportWarning|modelSupport\.warning|İstatistiksel güven/, "technical diagnostics are excluded from customer result screen");
      assert.doesNotMatch(wizard, /label="Rehin veya haciz var"|label="Satış zamanı"|label="Ruhsat sahibi benim"|label="Takas düşünüyorum"|Tercih edilen aranma zamanı/, "removed customer fields stay out of the UI");
      assert.match(wizard, /catalogBrands\.filter\(\(brand\) => brand !== "Jaguar"\)/, "Jaguar is hidden from customer catalog choices without changing the canonical catalog");
      assert.match(wizard, /Araç değer aralığı/, "customer result uses the approved value range heading");

      console.log(JSON.stringify({
        status: "PASS",
        isolatedDatabase: testDatabaseName,
        customerDatabaseWritten: false,
        cases: {
          application_vehicle_valuation_transaction: "PASS",
          admin_list_visibility_and_reference: "PASS",
          manual_estimate_redacted_from_customer_post_and_replay: "PASS",
          sales_role_redacted_from_list_and_detail: "PASS",
          owner_internal_estimate_visibility: "PASS",
          manual_review_flag_and_internal_trace_persisted: "PASS",
          backend_stable_unique_reference: "PASS",
          idempotent_double_submit: "PASS",
          phone_required_email_and_note_removed: "PASS",
          verification_not_required: "PASS",
          failed_transaction_has_no_persisted_success_records: "PASS",
          customer_success_waits_for_api_and_uses_server_reference: "PASS",
          commercial_offer_gate: "PASS"
        }
      }, null, 2));
    } finally {
      if (previousSecret === undefined) delete process.env.SESSION_SECRET;
      else process.env.SESSION_SECRET = previousSecret;
      await db.$disconnect();
    }
  } finally {
    await admin.$disconnect();
    if (createdTestDatabase) {
      const cleanup = new PrismaClient();
      await cleanup.$executeRawUnsafe(`DROP DATABASE "${testDatabaseName}" WITH (FORCE)`);
      await cleanup.$disconnect();
      console.log("PASS: only isolated phase 9.6.1 test database removed");
    }
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
