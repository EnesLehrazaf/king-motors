import "dotenv/config";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { ConflictException, ServiceUnavailableException } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";
import { CatalogService } from "../apps/api/src/modules/catalog/catalog.service";
import { vehicleCatalogRevision } from "@kingsauto/shared";

const databaseName = `kingsauto_catalog_release_${process.pid}`;
const sourceUrl = new URL(process.env.DATABASE_URL ?? "");
assert.equal(sourceUrl.hostname, "localhost");
assert.equal(sourceUrl.port, "5433");
assert.equal(sourceUrl.pathname, "/kingsauto");
const root = new PrismaClient();
let created = false;
const request = { ip: "127.0.0.1" } as never;

function run(args: string[], env: NodeJS.ProcessEnv) {
  const result = spawnSync("./node_modules/.bin/prisma", args, { env, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Prisma ${args.join(" ")} failed in isolated test database.`);
}

async function main() {
  const existing = await root.$queryRaw<Array<{ exists: boolean }>>`SELECT EXISTS(SELECT 1 FROM pg_database WHERE datname = ${databaseName}) AS exists`;
  assert.equal(existing[0]?.exists, false, "Refusing to modify an existing test database.");
  await root.$executeRawUnsafe(`CREATE DATABASE "${databaseName}"`);
  created = true;
  const testUrl = new URL(sourceUrl);
  testUrl.pathname = `/${databaseName}`;
  const testEnv = {
    ...process.env,
    DATABASE_URL: testUrl.toString(),
    ADMIN_SEED_EMAIL: "catalog-release-test@example.invalid",
    ADMIN_SEED_PASSWORD: randomBytes(32).toString("hex")
  };
  run(["migrate", "deploy"], testEnv);
  run(["db", "seed"], testEnv);
  const db = new PrismaClient({ datasources: { db: { url: testUrl.toString() } } });
  try {
    const owner = await db.user.findUniqueOrThrow({ where: { email: testEnv.ADMIN_SEED_EMAIL } });
    const actor = await db.user.create({ data: { email: "catalog-reviewer@example.invalid", passwordHash: "isolated-only", firstName: "Catalog", lastName: "Reviewer" } });
    const service = new CatalogService(db as never) as unknown as {
      bootstrapIfEmpty: () => Promise<void>;
      getActiveCatalog: () => Promise<{ catalogRevision: string; package: { variants: Array<{ id: string; equipmentPackage: string }>; combinations: unknown[] } }>;
      createCandidate: (actorId: string, request: never) => Promise<{ revision: string; status: string }>;
      publish: (revision: string, actorId: string, request: never) => Promise<unknown>;
      rollback: (revision: string, actorId: string, request: never) => Promise<unknown>;
      stageInMl: (pkg: { catalogRevision: string }, sha: string) => Promise<unknown>;
      activateInMl: (revision: string, sha: string) => Promise<void>;
    };
    await service.bootstrapIfEmpty();
    const baseline = await service.getActiveCatalog();
    assert.equal(baseline.catalogRevision, vehicleCatalogRevision);
    assert.equal(baseline.package.variants.length, 3142);
    assert.equal(baseline.package.combinations.length, 10913);
    const preservedCombination = await db.vehicleCatalogCombination.findFirstOrThrow({ orderBy: { id: "asc" } });
    run(["db", "seed"], testEnv);
    assert.deepEqual(await db.vehicleCatalogCombination.findUniqueOrThrow({ where: { id: preservedCombination.id } }), preservedCombination,
      "Recurring seed must not rewrite catalog support after an immutable release exists.");
    const originalVariant = baseline.package.variants[0];

    async function proposal(variantId: string, packageLabel: string, baseRevision: string) {
      const id = await db.catalogChangeProposal.create({ data: {
        targetKind: "variant", targetId: variantId, baseRevision, status: "approved_pending_sync",
        proposedChange: { equipmentPackage: packageLabel }, evidenceSource: "isolated test fixture",
        evidenceReference: `fixture-${packageLabel}`, createdById: owner.id, reviewedById: actor.id, reviewedAt: new Date()
      } });
      return id;
    }
    await proposal(originalVariant.id, "Isolated fixture A", baseline.catalogRevision);
    const candidateA = await service.createCandidate(owner.id, request);
    await proposal(originalVariant.id, "Isolated fixture B", baseline.catalogRevision);
    const candidateB = await service.createCandidate(owner.id, request);
    assert.equal(candidateA.status, "candidate");
    assert.equal(candidateB.status, "candidate");
    assert.notEqual(candidateA.revision, candidateB.revision);

    let stageInFlight = 0;
    let maximumStageInFlight = 0;
    let failActivationFor: string | null = null;
    service.stageInMl = async (pkg, sha) => {
      stageInFlight += 1;
      maximumStageInFlight = Math.max(maximumStageInFlight, stageInFlight);
      await new Promise((resolve) => setTimeout(resolve, 80));
      stageInFlight -= 1;
      return { status: "staged", catalogRevision: pkg.catalogRevision, sha256: sha };
    };
    service.activateInMl = async (revision) => {
      if (revision === failActivationFor) throw new Error("isolated ML activation outage");
    };
    const raced = await Promise.allSettled([
      service.publish(candidateA.revision, owner.id, request),
      service.publish(candidateB.revision, owner.id, request)
    ]);
    assert.equal(raced.filter((result) => result.status === "fulfilled").length, 1);
    assert.equal(maximumStageInFlight, 1, "PostgreSQL advisory lock must serialize candidate staging.");
    const loser = raced.find((result) => result.status === "rejected") as PromiseRejectedResult;
    assert.ok(loser.reason instanceof ConflictException && loser.reason.getStatus() === 409, "Stale concurrent candidate must be rejected.");
    const activeAfterRace = await db.catalogActivePointer.findUniqueOrThrow({ where: { id: "active" } });
    const activeRevisionBeforeFault = activeAfterRace.revision;

    const current = await service.getActiveCatalog();
    const secondVariant = current.package.variants[1];
    await proposal(secondVariant.id, "Isolated failure fixture", current.catalogRevision);
    const failureCandidate = await service.createCandidate(owner.id, request);
    failActivationFor = failureCandidate.revision;
    await assert.rejects(service.publish(failureCandidate.revision, owner.id, request), (error: unknown) => error instanceof ServiceUnavailableException);
    const recovered = await db.catalogActivePointer.findUniqueOrThrow({ where: { id: "active" } });
    assert.equal(recovered.revision, activeRevisionBeforeFault, "Failed ML activation must restore the prior DB pointer.");
    failActivationFor = null;
    await service.publish(failureCandidate.revision, owner.id, request);
    assert.equal((await db.catalogActivePointer.findUniqueOrThrow({ where: { id: "active" } })).revision, failureCandidate.revision);

    await service.rollback(baseline.catalogRevision, owner.id, request);
    assert.equal((await db.catalogActivePointer.findUniqueOrThrow({ where: { id: "active" } })).revision, baseline.catalogRevision);
    await assert.rejects(db.catalogRelease.update({ where: { revision: baseline.catalogRevision }, data: { sha256: "0".repeat(64) } }));
    await assert.rejects(db.catalogRelease.update({ where: { revision: failureCandidate.revision }, data: { baseRevision: baseline.catalogRevision } }));
    assert.equal(await db.vehicleCatalogVariant.count(), 3142, "Published package must not rewrite relational catalog IDs.");
    assert.equal(await db.vehicleCatalogCombination.count(), 10913);
    console.log("PASS: isolated catalog release bootstrap, immutable payload, concurrent stale-publish rejection, activation-failure rollback, successful publish, and rollback; existing canonical IDs preserved.");
  } finally {
    await db.$disconnect();
  }
}

async function finish() {
  try { await main(); }
  catch (error) { console.error(error instanceof Error ? error.message : "Isolated catalog release test failed."); process.exitCode = 1; }
  finally {
    await root.$disconnect();
    if (created) {
      const cleanup = new PrismaClient();
      await cleanup.$executeRawUnsafe(`DROP DATABASE "${databaseName}" WITH (FORCE)`);
      await cleanup.$disconnect();
      console.log("PASS: only the temporary catalog release test database was dropped.");
    }
  }
}
void finish();
