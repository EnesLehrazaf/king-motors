import "dotenv/config";
import { spawnSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";

const databaseName = "kingsauto_phase82_test";
const admin = new PrismaClient();
let created = false;
let exitCode = 0;

function run(command, args, env = process.env) {
  const result = spawnSync(command, args, { stdio: "inherit", env });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${args[0]} failed with exit code ${result.status}`);
}

try {
  const existing = await admin.$queryRaw`SELECT 1 FROM pg_database WHERE datname = ${databaseName}`;
  if (existing.length) throw new Error(`Refusing to modify existing database ${databaseName}.`);
  await admin.$executeRawUnsafe(`CREATE DATABASE "${databaseName}"`);
  created = true;

  const testUrl = new URL(process.env.DATABASE_URL);
  testUrl.pathname = `/${databaseName}`;
  const testEnv = { ...process.env, DATABASE_URL: testUrl.toString(), PHASE82_TEST_DATABASE_URL: testUrl.toString() };
  run("./node_modules/.bin/prisma", ["migrate", "deploy"], testEnv);
  run(process.execPath, ["--import=tsx", "scripts/test_phase82_integrity.ts"], {
    ...testEnv,
    TSX_TSCONFIG_PATH: "apps/api/tsconfig.json"
  });

  const unavailableUrl = new URL(testUrl);
  unavailableUrl.port = "1";
  const disconnected = new PrismaClient({ datasources: { db: { url: unavailableUrl.toString() } } });
  try {
    await disconnected.$queryRaw`SELECT 1`;
    throw new Error("Unreachable PostgreSQL test endpoint unexpectedly accepted a connection.");
  } catch (error) {
    if (error instanceof Error && error.message.includes("unexpectedly accepted")) throw error;
    console.log("PASS: PostgreSQL connection refusal produces an error and no successful result.");
  } finally {
    await disconnected.$disconnect();
  }
  const recovered = await admin.$queryRaw`SELECT current_database() AS db`;
  if (recovered[0]?.db !== "kingsauto") throw new Error("PostgreSQL recovery probe reached an unexpected database.");
  console.log("PASS: PostgreSQL connection recovered; existing Kings Auto database remains reachable.");
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  exitCode = 1;
} finally {
  await admin.$disconnect();
  if (created) {
    try {
      const cleanup = new PrismaClient();
      await cleanup.$executeRawUnsafe(`DROP DATABASE "${databaseName}" WITH (FORCE)`);
      await cleanup.$disconnect();
      console.log("PASS: temporary Kings Auto test database removed.");
    } catch (error) {
      console.error("FAILED to remove only the temporary Kings Auto test database:", error instanceof Error ? error.message : error);
      exitCode = 1;
    }
  }
}

process.exitCode = exitCode;
