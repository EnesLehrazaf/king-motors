import "dotenv/config";
import assert from "node:assert/strict";
import { ConflictException } from "@nestjs/common";
import { createHash, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";
import { CatalogService, type CatalogPackage } from "../apps/api/src/modules/catalog/catalog.service";

const databaseName = `kingsauto_catalog_import_${process.pid}_${randomBytes(3).toString("hex")}`;
const sourceUrl = new URL(process.env.DATABASE_URL ?? "");
assert.ok(["localhost", "127.0.0.1"].includes(sourceUrl.hostname), "Refusing a non-local PostgreSQL host.");
assert.equal(sourceUrl.port, "5433", "Refusing a PostgreSQL port other than the isolated-test port.");
assert.equal(sourceUrl.pathname, "/kingsauto", "Refusing an unexpected source database.");
const root = new PrismaClient();
let created = false;
const request = { ip: "127.0.0.1" } as never;

function runPrisma(args: string[], env: NodeJS.ProcessEnv) {
  const result = spawnSync("./node_modules/.bin/prisma", args, { env, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`Prisma ${args.join(" ")} failed in isolated import DB: ${(result.stderr || result.stdout).slice(-1200)}`);
}
function hash(bytes: Buffer) { return createHash("sha256").update(bytes).digest("hex"); }
const first = { brand: "King Import Test", series: "Model A", label: "1.5 Test", modelYear: 2024, bodyType: "Sedan", fuelType: "Benzin", transmission: "Otomatik", engineSize: "1.5", enginePower: "150 hp", drivetrain: "Önden çekiş", equipmentPackage: "Test", sourceUrl: "https://example.invalid/catalog", technicalEvidence: "https://example.invalid/specs", permissionStatus: "verified", permissionEvidence: "Explicit reuse permission" };
const second = { ...first, brand: "King Import Test", series: "Model B", label: "2.0 Test", modelYear: 2025, engineSize: "2.0", enginePower: "200 hp", sourceUrl: "https://example.invalid/catalog-b", technicalEvidence: "https://example.invalid/specs-b" };
const pending = { ...first, brand: "King Import Test", series: "Model C", label: "1.0 Test", permissionStatus: "pending", permissionEvidence: "" };
const jsonHeader = (records: unknown[]) => Buffer.from(JSON.stringify({ records }));
const csvHeader = "brand,series,label,modelYear,bodyType,fuelType,transmission,engineSize,enginePower,drivetrain,equipmentPackage,sourceUrl,technicalEvidence,permissionStatus,permissionEvidence\n";
function csvRow(value: Record<string, unknown>) { return ["brand","series","label","modelYear","bodyType","fuelType","transmission","engineSize","enginePower","drivetrain","equipmentPackage","sourceUrl","technicalEvidence","permissionStatus","permissionEvidence"].map((key) => String(value[key] ?? "")).join(","); }

async function main() {
  const exists = await root.$queryRaw<Array<{ exists: boolean }>>`SELECT EXISTS(SELECT 1 FROM pg_database WHERE datname = ${databaseName}) AS exists`;
  assert.equal(exists[0]?.exists, false, "Refusing to modify an existing database.");
  await root.$executeRawUnsafe(`CREATE DATABASE "${databaseName}"`); created = true;
  const isolatedUrl = new URL(sourceUrl); isolatedUrl.pathname = `/${databaseName}`;
  const testEnv = { ...process.env, DATABASE_URL: isolatedUrl.toString(), ADMIN_SEED_EMAIL: `catalog-import-${process.pid}@example.invalid`, ADMIN_SEED_PASSWORD: randomBytes(32).toString("hex") };
  runPrisma(["migrate", "deploy"], testEnv); runPrisma(["db", "seed"], testEnv);
  const db = new PrismaClient({ datasources: { db: { url: isolatedUrl.toString() } } });
  try {
    const author = await db.user.findUniqueOrThrow({ where: { email: testEnv.ADMIN_SEED_EMAIL } });
    const reviewer = await db.user.create({ data: { email: `catalog-import-review-${process.pid}@example.invalid`, passwordHash: "isolated-only", firstName: "İkinci", lastName: "OWNER" } });
    const service = new CatalogService(db as never) as unknown as {
      bootstrapIfEmpty(): Promise<void>;
      getActiveCatalog(): Promise<{ catalogRevision: string; sha256: string; package: CatalogPackage }>;
      previewImport(name: string, bytes: Buffer): Promise<{ baseRevision: string; activeSha256: string; previewFingerprint: string; counts: Record<string, number> }>;
      createImportPackageProposal(actorId: string, name: string, bytes: Buffer, baseRevision: string, token: string, request: never): Promise<{ id: string; catalogRevision: string; status: string; addedVariants: number; addedCombinations: number; excluded: Record<string, number> }>;
      reviewPackageProposal(id: string, decision: "approve", actorId: string, request: never): Promise<{ status: string }>;
      createCandidateFromPackageProposal(id: string, actorId: string, request: never): Promise<{ revision: string; status: string; variantCount: number; combinationCount: number }>;
    };
    await service.bootstrapIfEmpty();
    const baseline = await service.getActiveCatalog();
    const proposalsBeforePreview = await db.catalogPackageProposal.count();
    const manualBytes = jsonHeader([first]);
    const manualPreview = await service.previewImport("manual.json", manualBytes);
    assert.equal(manualPreview.counts.valid, 1);
    assert.equal(await db.catalogPackageProposal.count(), proposalsBeforePreview, "Preview must not write to the database.");
    await assert.rejects(service.createImportPackageProposal(author.id, "manual.json", manualBytes, baseline.catalogRevision, "0".repeat(64), request));
    const manualProposal = await service.createImportPackageProposal(author.id, "manual.json", manualBytes, manualPreview.baseRevision, manualPreview.previewFingerprint, request);
    assert.equal(manualProposal.status, "pending_review");
    assert.equal(manualProposal.addedVariants, 1); assert.equal(manualProposal.addedCombinations, 1);
    await assert.rejects(service.reviewPackageProposal(manualProposal.id, "approve", author.id, request), (error: unknown) =>
      error instanceof ConflictException && error.message === "Paket onayını, yükleyen kişiden farklı bir OWNER vermelidir.");
    assert.equal((await service.reviewPackageProposal(manualProposal.id, "approve", reviewer.id, request)).status, "approved_pending_sync");
    const manualCandidate = await service.createCandidateFromPackageProposal(manualProposal.id, author.id, request);
    assert.equal(manualCandidate.status, "candidate");
    assert.equal(manualCandidate.variantCount, 3143); assert.equal(manualCandidate.combinationCount, 10914);
    const candidatePackage = await db.catalogRelease.findUniqueOrThrow({ where: { revision: manualCandidate.revision }, select: { package: true } });
    const appended = candidatePackage.package as unknown as CatalogPackage;
    for (const old of baseline.package.variants) assert.deepEqual(appended.variants.find((item) => item.id === old.id), old);
    for (const old of baseline.package.combinations) assert.deepEqual(appended.combinations.find((item) => item.id === old.id), old);
    assert.equal((await db.catalogActivePointer.findUniqueOrThrow({ where: { id: "active" } })).revision, baseline.catalogRevision, "Candidate creation must not publish.");

    const bulkBytes = Buffer.from(csvHeader + [second, pending].map(csvRow).join("\n") + "\n");
    const bulkPreview = await service.previewImport("bulk.csv", bulkBytes);
    assert.equal(bulkPreview.counts.valid, 1); assert.equal(bulkPreview.counts["permission-pending"], 1);
    assert.equal(await db.catalogPackageProposal.count(), proposalsBeforePreview + 1, "Second preview must not write a proposal.");
    const bulkProposal = await service.createImportPackageProposal(author.id, "bulk.csv", bulkBytes, baseline.catalogRevision, bulkPreview.previewFingerprint, request);
    assert.equal(bulkProposal.addedVariants, 1); assert.equal(bulkProposal.addedCombinations, 1);
    assert.equal(bulkProposal.excluded["permission-pending"], 1);
    await service.reviewPackageProposal(bulkProposal.id, "approve", reviewer.id, request);
    const bulkCandidate = await service.createCandidateFromPackageProposal(bulkProposal.id, author.id, request);
    assert.equal(bulkCandidate.status, "candidate");
    assert.equal((await db.catalogActivePointer.findUniqueOrThrow({ where: { id: "active" } })).revision, baseline.catalogRevision);
    assert.equal(await db.customerApplication.count(), 0);
    assert.equal(hash(Buffer.from(JSON.stringify(baseline.package))), hash(Buffer.from(JSON.stringify((await service.getActiveCatalog()).package))));
    console.log("PASS: isolated manual JSON import, CSV batch preview, no-write preview, stale-token rejection, permission-pending exclusion, immutable OWNER approval, candidate generation and unchanged active pointer/base records.");
  } finally { await db.$disconnect(); }
}

async function finish() {
  try { await main(); }
  catch (error) { console.error(error instanceof Error ? error.message : "Isolated import test failed."); process.exitCode = 1; }
  finally {
    await root.$disconnect();
    if (created) {
      const cleanup = new PrismaClient();
      await cleanup.$executeRawUnsafe(`DROP DATABASE "${databaseName}" WITH (FORCE)`);
      await cleanup.$disconnect();
      console.log("PASS: only the temporary catalog import database was dropped.");
    }
  }
}
void finish();
