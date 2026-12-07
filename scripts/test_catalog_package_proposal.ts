import "dotenv/config";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { ConflictException } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";
import { CatalogService, type CatalogPackage } from "../apps/api/src/modules/catalog/catalog.service";

const databaseName = `kingsauto_catalog_package_${process.pid}_${randomBytes(3).toString("hex")}`;
const sourceUrl = new URL(process.env.DATABASE_URL ?? "");
assert.ok(["localhost", "127.0.0.1"].includes(sourceUrl.hostname), "Refusing a non-local PostgreSQL host.");
assert.equal(sourceUrl.port, "5433", "Refusing a PostgreSQL port other than the local test port.");
assert.equal(sourceUrl.pathname, "/kingsauto", "Refusing an unexpected source database.");
const root = new PrismaClient();
let created = false;
const request = { ip: "127.0.0.1" } as never;

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const item = value as Record<string, unknown>;
    return `{${Object.keys(item).sort().map((key) => `${JSON.stringify(key)}:${canonical(item[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}
function hash(value: unknown) { return createHash("sha256").update(canonical(value)).digest("hex"); }
function runPrisma(args: string[], env: NodeJS.ProcessEnv) {
  const result = spawnSync("./node_modules/.bin/prisma", args, { env, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`Prisma ${args.join(" ")} failed in the isolated database: ${(result.stderr || result.stdout).slice(-2000)}`);
}

async function main() {
  const existing = await root.$queryRaw<Array<{ exists: boolean }>>`SELECT EXISTS(SELECT 1 FROM pg_database WHERE datname = ${databaseName}) AS exists`;
  assert.equal(existing[0]?.exists, false, "Refusing to modify an existing database.");
  await root.$executeRawUnsafe(`CREATE DATABASE "${databaseName}"`);
  created = true;
  const testUrl = new URL(sourceUrl);
  testUrl.pathname = `/${databaseName}`;
  const testEnv = {
    ...process.env,
    DATABASE_URL: testUrl.toString(),
    ADMIN_SEED_EMAIL: `package-test-${process.pid}@example.invalid`,
    ADMIN_SEED_PASSWORD: randomBytes(32).toString("hex")
  };
  runPrisma(["migrate", "deploy"], testEnv);
  runPrisma(["db", "seed"], testEnv);
  const db = new PrismaClient({ datasources: { db: { url: testUrl.toString() } } });
  try {
    const author = await db.user.findUniqueOrThrow({ where: { email: testEnv.ADMIN_SEED_EMAIL } });
    const reviewer = await db.user.create({ data: { email: `package-review-${process.pid}@example.invalid`, passwordHash: "isolated-only", firstName: "Paket", lastName: "İnceleyen" } });
    const service = new CatalogService(db as never) as unknown as {
      bootstrapIfEmpty(): Promise<void>;
      getActiveCatalog(): Promise<{ catalogRevision: string; package: CatalogPackage }>;
      uploadPackageProposal(actorId: string, baseRevision: string, bytes: Buffer, sha: string, request: never): Promise<{ id: string; status: string; sourceSha256: string; packageSha256: string }>;
      reviewPackageProposal(id: string, decision: "approve" | "reject", actorId: string, request: never): Promise<{ status: string }>;
      createCandidateFromPackageProposal(id: string, actorId: string, request: never): Promise<{ revision: string; status: string }>;
      publish(revision: string, actorId: string, request: never): Promise<unknown>;
      rollback(revision: string, actorId: string, request: never): Promise<unknown>;
      stageInMl(pkg: CatalogPackage, sha: string): Promise<unknown>;
      activateInMl(revision: string, sha: string): Promise<void>;
      validatePackage(pkg: CatalogPackage, base?: CatalogPackage): void;
    };
    await service.bootstrapIfEmpty();
    const baseline = await service.getActiveCatalog();
    const preparedBytes = readFileSync(join(process.cwd(), "services/ml-api/models/catalog-releases/v1-90117e862d7358e4.json"));
    const preparedPackage = JSON.parse(preparedBytes.toString("utf8")) as CatalogPackage;
    service.validatePackage(preparedPackage);
    assert.equal(preparedPackage.catalogRevision, "v1-90117e862d7358e4");
    assert.equal(preparedPackage.variants.length, 3142);
    assert.equal(preparedPackage.combinations.length, 10913);
    const candidate = structuredClone(baseline.package);
    candidate.catalogRevision = `v1-${randomBytes(8).toString("hex")}`;
    candidate.source = { ...candidate.source, testFixture: "isolated-package-proposal" };
    const bytes = Buffer.from(JSON.stringify(candidate));
    const sourceSha = createHash("sha256").update(bytes).digest("hex");

    await assert.rejects(service.uploadPackageProposal(author.id, baseline.catalogRevision, bytes, "0".repeat(64), request), ConflictException,
      "Incorrect raw-file SHA-256 must be rejected before a row is created.");
    assert.equal(await db.catalogPackageProposal.count(), 0);
    const proposal = await service.uploadPackageProposal(author.id, baseline.catalogRevision, bytes, sourceSha, request);
    assert.equal(proposal.status, "pending_review");
    assert.equal(proposal.sourceSha256, sourceSha);
    assert.equal(proposal.packageSha256, hash(candidate));
    assert.equal(await db.catalogPackageProposal.count(), 1);
    await assert.rejects(service.reviewPackageProposal(proposal.id, "approve", author.id, request), ConflictException,
      "The package author must not approve their own submission.");

    const reviewed = await service.reviewPackageProposal(proposal.id, "approve", reviewer.id, request);
    assert.equal(reviewed.status, "approved_pending_sync");
    await assert.rejects(db.catalogPackageProposal.update({ where: { id: proposal.id }, data: { package: {} } }), undefined,
      "Database trigger must make proposal content immutable.");

    const release = await service.createCandidateFromPackageProposal(proposal.id, author.id, request);
    assert.equal(release.revision, candidate.catalogRevision);
    assert.equal(release.status, "candidate");
    assert.equal((await service.createCandidateFromPackageProposal(proposal.id, author.id, request)).revision, release.revision,
      "Repeated candidate creation must return the same immutable release.");

    service.stageInMl = async (pkg, sha) => ({ status: "staged", catalogRevision: pkg.catalogRevision, sha256: sha });
    let failActivation = true;
    service.activateInMl = async () => { if (failActivation) throw new Error("isolated activation fault"); };
    await assert.rejects(service.publish(release.revision, reviewer.id, request));
    assert.equal((await db.catalogActivePointer.findUniqueOrThrow({ where: { id: "active" } })).revision, baseline.catalogRevision,
      "A failed ML activation must keep the active pointer on the prior release.");
    assert.equal((await db.catalogPackageProposal.findUniqueOrThrow({ where: { id: proposal.id } })).status, "approved_pending_sync",
      "A failed activation must return the package proposal to approved state.");

    failActivation = false;
    await service.publish(release.revision, reviewer.id, request);
    assert.equal((await db.catalogPackageProposal.findUniqueOrThrow({ where: { id: proposal.id } })).status, "published");
    await service.rollback(baseline.catalogRevision, reviewer.id, request);
    assert.equal((await db.catalogActivePointer.findUniqueOrThrow({ where: { id: "active" } })).revision, baseline.catalogRevision);
    assert.equal(await db.customerApplication.count(), 0, "The isolated package test must not create application records.");
    console.log("PASS: prepared candidate package schema/identity/counts; isolated bulk package SHA validation, distinct-owner review, immutable proposal, idempotent candidate, publication recovery and rollback.");
  } finally { await db.$disconnect(); }
}

async function finish() {
  try { await main(); }
  catch (error) { console.error(error instanceof Error ? error.message : "Isolated package proposal test failed."); process.exitCode = 1; }
  finally {
    await root.$disconnect();
    if (created) {
      const cleanup = new PrismaClient();
      await cleanup.$executeRawUnsafe(`DROP DATABASE "${databaseName}" WITH (FORCE)`);
      await cleanup.$disconnect();
      console.log("PASS: only the temporary catalog package test database was dropped.");
    }
  }
}
void finish();
