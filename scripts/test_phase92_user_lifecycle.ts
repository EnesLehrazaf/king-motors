import "dotenv/config";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";
import { AdminService } from "../apps/api/src/modules/admin/admin.service";
import { AuthService } from "../apps/api/src/modules/auth/auth.service";

const sourceUrl = new URL(process.env.DATABASE_URL ?? "");
assert.equal(sourceUrl.hostname, "localhost");
assert.equal(sourceUrl.port, "5433");
assert.equal(sourceUrl.pathname, "/kingsauto");
const databaseName = "kingsauto_phase92_user_test";
const root = new PrismaClient();
let created = false;

function assertConflict(result: Promise<unknown>) {
  return assert.rejects(result, (error: { getStatus?: () => number }) => error.getStatus?.() === 409);
}

async function main() {
  const exists = await root.$queryRaw<Array<{ exists: boolean }>>`SELECT EXISTS(SELECT 1 FROM pg_database WHERE datname = ${databaseName}) AS exists`;
  assert.equal(exists[0]?.exists, false, "Refusing to touch an existing test database.");
  await root.$executeRawUnsafe(`CREATE DATABASE "${databaseName}"`);
  created = true;
  const testUrl = new URL(sourceUrl);
  testUrl.pathname = `/${databaseName}`;
  const migration = spawnSync("./node_modules/.bin/prisma", ["migrate", "deploy"], { encoding: "utf8", env: { ...process.env, DATABASE_URL: testUrl.toString() } });
  if (migration.status !== 0) throw new Error("Isolated Phase 9.2 migration failed.");
  const db = new PrismaClient({ datasources: { db: { url: testUrl.toString() } } });
  try {
    await db.role.createMany({ data: [{ name: "OWNER" }, { name: "MANAGER" }, { name: "SALES_REP" }] });
    const owner = await db.user.create({ data: { email: "owner@example.invalid", firstName: "Test", lastName: "Owner", passwordHash: "fixture-only" } });
    const ownerRole = await db.role.findUniqueOrThrow({ where: { name: "OWNER" } });
    await db.userRole.create({ data: { userId: owner.id, roleId: ownerRole.id } });
    const request = { ip: "127.0.0.1" } as never;
    const admin = new AdminService(db as never);
    const auth = new AuthService(db as never);

    const createdUser = await admin.createUserAccount({ email: "new.user@example.invalid", firstName: "New", lastName: "User", roles: ["SALES_REP"] }, owner.id, request);
    assert.equal(createdUser.delivery, "local_manual_only");
    await assertConflict(admin.createUserAccount({ email: "new.user@example.invalid", firstName: "Duplicate", lastName: "User", roles: ["SALES_REP"] }, owner.id, request));
    const activationToken = new URL(`http://localhost${createdUser.activationPath}`).hash.slice("#token=".length);
    await auth.activateAccount(activationToken, "Test-Strong-Passphrase-29!");
    await assertConflict(auth.activateAccount(activationToken, "Test-Strong-Passphrase-30!"));
    const user = await db.user.findUniqueOrThrow({ where: { email: "new.user@example.invalid" } });
    assert.equal(user.isActive, true);
    assert.equal(await auth.getUserFromRequest({ headers: {}, cookies: { kingsauto_session: (await auth.login(user.email, "Test-Strong-Passphrase-29!")).sessionToken } } as never) !== null, true);

    const login = await auth.login(user.email, "Test-Strong-Passphrase-29!");
    const oldSessionRequest = { headers: {}, cookies: { kingsauto_session: login.sessionToken } } as never;
    await admin.updateUserRoles(user.id, ["MANAGER"], owner.id, request);
    assert.equal(await auth.getUserFromRequest(oldSessionRequest), null, "Role change must invalidate prior session immediately.");

    const preResetSession = await auth.login(user.email, "Test-Strong-Passphrase-29!");
    const reset = await admin.createPasswordReset(user.id, owner.id, request);
    const resetToken = new URL(`http://localhost${reset.resetPath}`).hash.slice("#token=".length);
    assert.equal(await auth.getUserFromRequest({ headers: {}, cookies: { kingsauto_session: preResetSession.sessionToken } } as never), null, "Password reset issuance revokes sessions immediately.");
    await auth.completePasswordReset(resetToken, "Test-Strong-Passphrase-31!");
    await assertConflict(auth.completePasswordReset(resetToken, "Test-Strong-Passphrase-32!"));
    await assert.rejects(auth.login(user.email, "Test-Strong-Passphrase-29!"), (error: { getStatus?: () => number }) => error.getStatus?.() === 401);
    const fresh = await auth.login(user.email, "Test-Strong-Passphrase-31!");
    assert.ok(fresh.sessionToken);

    await admin.revokeUserSessions(user.id, owner.id, request);
    assert.equal(await auth.getUserFromRequest({ headers: {}, cookies: { kingsauto_session: fresh.sessionToken } } as never), null);
    const auditCount = await db.auditLog.count({ where: { entityId: user.id } });
    assert.ok(auditCount >= 5, "User lifecycle operations must leave audit events.");
    console.log("PASS: isolated user create/activation, one-time token replay rejection (409), role-change and reset session revocation, password replacement, manual session revocation, and audit history.");
  } finally {
    await db.$disconnect();
  }
}

async function run() {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  } finally {
    await root.$disconnect();
    if (created) {
      const cleanup = new PrismaClient();
      await cleanup.$executeRawUnsafe(`DROP DATABASE "${databaseName}" WITH (FORCE)`);
      await cleanup.$disconnect();
      console.log("PASS: only isolated Phase 9.2 database removed; Kings Auto production records untouched.");
    }
  }
}

void run();
