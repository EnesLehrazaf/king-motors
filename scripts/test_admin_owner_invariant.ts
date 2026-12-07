import "dotenv/config";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";
import { AdminService } from "../apps/api/src/modules/admin/admin.service";

const databaseName = "kingsauto_phase91_owner_test";
const sourceUrl = new URL(process.env.DATABASE_URL ?? "");
assert.equal(sourceUrl.hostname, "localhost");
assert.equal(sourceUrl.port, "5433");
assert.equal(sourceUrl.pathname, "/kingsauto");
const admin = new PrismaClient();
let created = false;

function deployMigrations(url: string) {
  const result = spawnSync("./node_modules/.bin/prisma", ["migrate", "deploy"], {
    cwd: process.cwd(), encoding: "utf8", env: { ...process.env, DATABASE_URL: url }, stdio: "ignore"
  });
  if (result.error || result.status !== 0) throw new Error("Isolated owner test database migration failed.");
}

async function main() {
try {
  const exists = await admin.$queryRaw<Array<{ exists: boolean }>>`SELECT EXISTS(SELECT 1 FROM pg_database WHERE datname = ${databaseName}) AS exists`;
  assert.equal(exists[0]?.exists, false, "Refusing to modify an existing test database.");
  await admin.$executeRawUnsafe(`CREATE DATABASE "${databaseName}"`);
  created = true;
  const testUrl = new URL(sourceUrl);
  testUrl.pathname = `/${databaseName}`;
  deployMigrations(testUrl.toString());
  const db = new PrismaClient({ datasources: { db: { url: testUrl.toString() } } });
  try {
    const ownerRole = await db.role.upsert({ where: { name: "OWNER" }, update: {}, create: { name: "OWNER" } });
    const managerRole = await db.role.upsert({ where: { name: "MANAGER" }, update: {}, create: { name: "MANAGER" } });
    const a = await db.user.create({ data: { email: "owner-a@example.invalid", passwordHash: "isolated", firstName: "Owner", lastName: "A" } });
    const b = await db.user.create({ data: { email: "owner-b@example.invalid", passwordHash: "isolated", firstName: "Owner", lastName: "B" } });
    await db.userRole.createMany({ data: [{ userId: a.id, roleId: ownerRole.id }, { userId: b.id, roleId: ownerRole.id }] });
    const service = new AdminService(db as never);
    const request = { ip: "127.0.0.1" } as never;

    const deactivation = await Promise.allSettled([
      service.updateUserActive(a.id, false, b.id, request),
      service.updateUserActive(b.id, false, a.id, request)
    ]);
    assert.equal(deactivation.filter((result) => result.status === "fulfilled").length, 1);
    assert.equal(deactivation.filter((result) => result.status === "rejected" && result.reason?.getStatus?.() === 409).length, 1);
    let activeOwners = await db.user.count({ where: { isActive: true, roles: { some: { role: { name: "OWNER" } } } } });
    assert.equal(activeOwners, 1, "Concurrent deactivation must preserve one active OWNER.");

    await db.user.updateMany({ where: { id: { in: [a.id, b.id] } }, data: { isActive: true } });
    await db.userRole.deleteMany({ where: { userId: { in: [a.id, b.id] }, roleId: managerRole.id } });
    await db.userRole.createMany({ data: [{ userId: a.id, roleId: ownerRole.id }, { userId: b.id, roleId: ownerRole.id }], skipDuplicates: true });
    const demotion = await Promise.allSettled([
      service.updateUserRoles(a.id, ["MANAGER"], b.id, request),
      service.updateUserRoles(b.id, ["MANAGER"], a.id, request)
    ]);
    assert.equal(demotion.filter((result) => result.status === "fulfilled").length, 1);
    assert.equal(demotion.filter((result) => result.status === "rejected" && result.reason?.getStatus?.() === 409).length, 1);
    activeOwners = await db.user.count({ where: { isActive: true, roles: { some: { role: { name: "OWNER" } } } } });
    assert.equal(activeOwners, 1, "Concurrent role demotion must preserve one active OWNER.");
    console.log("PASS: concurrent OWNER deactivation and role removal preserve one active OWNER; losing changes return HTTP 409.");
  } finally { await db.$disconnect(); }
} finally {
  await admin.$disconnect();
  if (created) {
    const cleanup = new PrismaClient();
    await cleanup.$executeRawUnsafe(`DROP DATABASE "${databaseName}" WITH (FORCE)`);
    await cleanup.$disconnect();
    console.log("PASS: isolated owner test database removed; production Kings Auto records untouched.");
  }
}

}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
