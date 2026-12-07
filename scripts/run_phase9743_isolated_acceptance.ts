import "dotenv/config";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { AddressInfo } from "node:net";
import { closeSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Prisma, PrismaClient } from "@prisma/client";

const PROJECT = process.cwd();
const EXPECTED_REVISION = "v1-90117e862d7358e4";
const EXPECTED_CATALOG_SHA = "84c0f7140a8780887fc8158fbad99ae2843b599e83c9c5f460f8634a10b9b537";
const EXPECTED_MODEL_SHA = "609071901fa4de13e55b53adac355f275dd865c544b37a067d674c996923702b";
const CANDIDATE_PATH = "packages/shared/src/data/vehicle-catalog.json";
type Scenario = { key: string; brand: string; series: string; label: string; year: number; mileage: number; mapped: boolean; bodyType?: string };
const EXPECTED_CASES: Scenario[] = [
  { key: "passat2017", brand: "Volkswagen", series: "Passat", label: "1.6 TDi BlueMotion Comfortline", year: 2017, mileage: 174000, mapped: true },
  { key: "symbolJoy2018", brand: "Renault", series: "Symbol", label: "1.5 dCi Joy", year: 2018, mileage: 130000, mapped: true },
  { key: "symbolAuthentique2008", brand: "Renault", series: "Symbol", label: "1.5 dCi Authentique", year: 2008, mileage: 155000, mapped: true },
  { key: "bmwCoupe2015", brand: "BMW", series: "4 Serisi", label: "420d Coupé M Sport", year: 2015, mileage: 230000, mapped: false, bodyType: "Coupe" },
  { key: "bmwGranCoupe2015", brand: "BMW", series: "4 Serisi", label: "420d Gran Coupe", year: 2015, mileage: 230000, mapped: false, bodyType: "Gran Coupe" }
];

type Catalog = {
  catalogRevision: string;
  supportSnapshot: { id: string };
  variants: CandidateVariant[];
  combinations: CandidateCombination[];
};
type Capture = { request: MlPredictionRequest; response: MlPredictionResponse };
type CandidateVariant = {
  id: string; brand: string; series: string; label: string; yearFrom: number; yearTo: number | null; bodyType: string;
  fuelType: string; transmission: string; engineSize: string; enginePower: string; drivetrain: string; equipmentPackage: string;
};
type CandidateFeatures = { bodyType: string | null; drivetrain: string | null; engineCc: number | null; enginePowerHp: number | null };
type CandidateCombination = {
  id: string; variantId: string; modelYear: number;
  support: { status: string; modelFeatureMappingStatus: "mapped" | "ambiguous" | "not-modeled"; datasetRows: number | null; trainingRows: number | null; modelFeatures: CandidateFeatures | null };
  verifiedVehicleSpecs?: { bodyType: string; engineSize: string; enginePower: string; drivetrain: string };
  modelFeatureMappingEvidence?: { sourceSha256: string };
};
type MlPredictionRequest = {
  catalogRevision: string;
  vehicle: { catalogCombinationId: string; brand: string; model: string; modelYear: number; bodyType: string; fuelType: string; transmission: string; engineSize: string; enginePower: string; trimPackage: string; drivetrain: string };
  kilometre: number; vites_tipi: string; yakit_tipi: string; tramer: number | null; degisen: number; boyali: number; konum: string;
};
type MlPredictionResponse = {
  catalogRevision: string; catalogCombinationId: string; support: { snapshotId: string; trainingRows: number | null }; modelArtifactSha256: string;
  input: { marka: string; seri: string; model: string; yil: number; kilometre: number; kasa_tipi: string; cekis: string; motor_hacmi: number; motor_gucu: number; vites_tipi: string; yakit_tipi: string; tramer: number | null; degisen: number; boyali: number; konum: string };
};
type ApplicationResponse = { applicationId: string; reference: string; manualReviewRequired: boolean; valuation: unknown };
type SavedApplication = Prisma.CustomerApplicationGetPayload<{ include: { vehicle: true; valuation: true } }>;

function sha256(value: Buffer | string) {
  return createHash("sha256").update(value).digest("hex");
}

async function freePort() {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const port = (server.address() as AddressInfo).port;
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function listen(server: Server, port: number) {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve());
  });
}

function redactDiagnostic(value: string) {
  let output = value;
  for (const [key, secret] of Object.entries(process.env)) {
    if (secret && /secret|token|password|credential|database_url|direct_url/i.test(key)) output = output.split(secret).join("[REDACTED]");
  }
  return output
    .replace(/(postgres(?:ql)?:\/\/)[^\s/@:]+(?::[^\s/@]*)?@/gi, "$1[REDACTED]@")
    .replace(/((?:secret|token|password|authorization|credential)\s*[=:]\s*)[^\s,;]+/gi, "$1[REDACTED]")
    .slice(-12000);
}

function logTail(filePath: string | undefined) {
  if (!filePath || !existsSync(filePath)) return "(no output captured)";
  return redactDiagnostic(readFileSync(filePath, "utf8"));
}

async function waitForJson<T>(
  service: "ML" | "NestJS API", url: string, timeoutMs: number, ready: (value: unknown) => boolean,
  expectedRevision: string, child: ChildProcess, logPath: string, spawnErrors: string[]
): Promise<T> {
  const until = Date.now() + timeoutMs;
  let lastResponse = "no HTTP response yet";
  while (Date.now() < until) {
    if (spawnErrors.length) throw new Error(`${service} process could not start: ${redactDiagnostic(spawnErrors.join("; "))}; stderr: ${logTail(logPath)}`);
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`${service} process exited before readiness (code=${child.exitCode ?? "none"}, signal=${child.signalCode ?? "none"}); stderr: ${logTail(logPath)}`);
    }
    try {
      const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(3000) });
      const bodyText = (await response.text()).slice(0, 3000);
      let value: unknown;
      try { value = JSON.parse(bodyText); } catch { value = undefined; }
      if (service === "NestJS API" && value && typeof value === "object" && "catalog" in value && (value as { catalog: unknown }).catalog === "out_of_sync") {
        throw new Error("NestJS API health responded, but catalog synchronization is out of sync with ML.");
      }
      if (value && typeof value === "object" && "catalogRevision" in value) {
        const revision = String((value as { catalogRevision: unknown }).catalogRevision);
        if (revision !== expectedRevision) {
          throw new Error(`${service} health responded, but catalog revision mismatched: expected ${expectedRevision}, received ${revision}.`);
        }
      }
      lastResponse = `HTTP ${response.status}: ${redactDiagnostic(bodyText || "<empty body>")}`;
      if (response.ok && ready(value)) return value as T;
    } catch (error) {
      if (error instanceof Error && /catalog revision mismatched|catalog synchronization is out of sync/.test(error.message)) throw error;
      lastResponse = error instanceof Error ? error.message : "request failed";
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${service} health timed out at ${new URL(url).pathname}; last response: ${lastResponse}; stderr: ${logTail(logPath)}`);
}

function spawnWithLogs(command: string, args: string[], options: Parameters<typeof spawn>[2], stdoutPath: string, stderrPath: string) {
  const stdoutFd = openSync(stdoutPath, "a", 0o600);
  const stderrFd = openSync(stderrPath, "a", 0o600);
  try {
    return spawn(command, args, { ...options, stdio: ["ignore", stdoutFd, stderrFd] });
  } finally {
    closeSync(stdoutFd);
    closeSync(stderrFd);
  }
}

async function collectRequestBody(request: IncomingMessage, maxBytes = 12 * 1024 * 1024) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > maxBytes) throw new Error("proxied body exceeds test limit");
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

function makeMlCaptureProxy(targetPort: number, captures: Capture[]) {
  return createServer(async (incoming: IncomingMessage, outgoing: ServerResponse) => {
    const pathname = incoming.url ?? "/";
    if (incoming.method !== "POST" || !["/api/predict", "/api/admin/catalog/stage", "/api/admin/catalog/activate"].includes(pathname)) {
      outgoing.writeHead(404, { "Content-Type": "application/json" });
      outgoing.end(JSON.stringify({ error: "not found" }));
      return;
    }
    try {
      const body = await collectRequestBody(incoming);
      const headers = new Headers();
      for (const [key, value] of Object.entries(incoming.headers)) {
        if (value && !["host", "connection", "content-length"].includes(key.toLowerCase())) headers.set(key, Array.isArray(value) ? value.join(",") : value);
      }
      const upstream = await fetch(`http://127.0.0.1:${targetPort}${pathname}`, {
        method: "POST",
        headers,
        body,
        signal: AbortSignal.timeout(30000)
      });
      const responseBody = Buffer.from(await upstream.arrayBuffer());
      outgoing.writeHead(upstream.status, { "Content-Type": upstream.headers.get("content-type") ?? "application/json" });
      outgoing.end(responseBody);
      if (pathname === "/api/predict" && upstream.ok) {
        captures.push({ request: JSON.parse(body.toString("utf8")) as MlPredictionRequest, response: JSON.parse(responseBody.toString("utf8")) as MlPredictionResponse });
      }
    } catch {
      if (!outgoing.headersSent) outgoing.writeHead(502, { "Content-Type": "application/json" });
      outgoing.end(JSON.stringify({ error: "isolated ML proxy failed" }));
    }
  });
}

function assertCandidateCopies(catalogBytes: Buffer) {
  const copies = [
    CANDIDATE_PATH,
    "packages/shared/dist/data/vehicle-catalog.json",
    "services/ml-api/models/canonical-vehicle-catalog.json"
  ];
  for (const relativePath of copies) {
    const bytes = readFileSync(path.join(PROJECT, relativePath));
    assert.equal(sha256(bytes), EXPECTED_CATALOG_SHA, `${relativePath} is not the approved candidate artifact`);
    assert.deepEqual(bytes, catalogBytes, `${relativePath} differs from the approved candidate artifact`);
  }
}

function makeDraft(catalog: Catalog, scenario: Scenario, caseIndex: number) {
  const variant = catalog.variants.find((item) => item.brand === scenario.brand && item.series === scenario.series && item.label === scenario.label);
  assert.ok(variant, `candidate catalog variant missing for ${scenario.key}`);
  const combination = catalog.combinations.find((item) => item.variantId === variant.id && item.modelYear === scenario.year);
  assert.ok(combination, `candidate catalog year combination missing for ${scenario.key}`);
  assert.equal(combination.support?.modelFeatureMappingStatus === "mapped", scenario.mapped, `model support mismatch for ${scenario.key}`);
  if (scenario.bodyType) assert.equal(combination.verifiedVehicleSpecs?.bodyType ?? variant.bodyType, scenario.bodyType);
  const verified = combination.verifiedVehicleSpecs;
  const draft = {
    customer: { firstName: "Phase", lastName: `9743${caseIndex}`, phone: `+90500097${String(caseIndex).padStart(4, "0")}`, city: "İstanbul" },
    vehicle: {
      catalogRevision: catalog.catalogRevision,
      catalogCombinationId: combination.id,
      brand: variant.brand,
      model: variant.series,
      modelYear: combination.modelYear,
      bodyType: verified?.bodyType ?? variant.bodyType,
      fuelType: variant.fuelType,
      transmission: variant.transmission,
      engineSize: verified?.engineSize ?? variant.engineSize,
      enginePower: verified?.enginePower ?? variant.enginePower,
      drivetrain: verified?.drivetrain ?? variant.drivetrain,
      trimPackage: variant.label,
      mileage: scenario.mileage,
      color: "Beyaz",
      city: "İstanbul"
    },
    damage: {
      tramerStatus: "unknown",
      tramerAmount: null,
      heavyDamageRecord: false,
      authorizedServiceHistory: false,
      spareKey: false,
      commercialUseHistory: false,
      smoking: false
    },
    equipment: [],
    parts: Object.fromEntries(["frontBumper", "rearBumper", "hood", "trunkLid", "roof", "rightFrontFender", "leftFrontFender", "rightRearFender", "leftRearFender", "rightFrontDoor", "leftFrontDoor", "rightRearDoor", "leftRearDoor", "rightRockerPanel", "leftRockerPanel", "pillars", "chassis"].map((key) => [key, "original"])),
    consents: { kvkkNotice: true, offerContact: true, marketing: false }
  };
  return { draft, variant, combination };
}

let adminDb: PrismaClient | null = null;
let isolatedDb: PrismaClient | null = null;
let apiProcess: ChildProcess | null = null;
let mlProcess: ChildProcess | null = null;
let proxyServer: Server | null = null;
let databaseName: string | null = null;
let databaseCreated = false;
let tempDirectory: string | null = null;
let mlStdoutLog: string | undefined;
let mlStderrLog: string | undefined;
let apiStdoutLog: string | undefined;
let apiStderrLog: string | undefined;
let runtimePaths: Record<string, unknown> | undefined;
let cleanupPromise: Promise<void> | null = null;
const cleanupErrors: string[] = [];

async function cleanup() {
  if (cleanupPromise) return cleanupPromise;
  cleanupPromise = (async () => {
    if (apiProcess && apiProcess.exitCode === null && apiProcess.signalCode === null) {
      apiProcess.kill("SIGTERM");
      await Promise.race([new Promise<void>((resolve) => apiProcess?.once("exit", () => resolve())), new Promise((resolve) => setTimeout(resolve, 5000))]);
      if (apiProcess.exitCode === null && apiProcess.signalCode === null) apiProcess.kill("SIGKILL");
    }
    apiProcess = null;
    if (proxyServer?.listening) await new Promise<void>((resolve) => proxyServer?.close(() => resolve()));
    proxyServer = null;
    if (mlProcess && mlProcess.exitCode === null && mlProcess.signalCode === null) {
      mlProcess.kill("SIGTERM");
      await Promise.race([new Promise<void>((resolve) => mlProcess?.once("exit", () => resolve())), new Promise((resolve) => setTimeout(resolve, 5000))]);
      if (mlProcess.exitCode === null && mlProcess.signalCode === null) mlProcess.kill("SIGKILL");
    }
    mlProcess = null;
    if (isolatedDb) await isolatedDb.$disconnect().catch(() => undefined);
    isolatedDb = null;
    if (databaseCreated && databaseName && adminDb) {
      try {
        assert.match(databaseName, /^kingsauto_phase9743_[0-9]+_[a-f0-9]{8}$/);
        await adminDb.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`);
        databaseCreated = false;
      } catch { cleanupErrors.push("isolated test database could not be dropped"); }
    }
    if (tempDirectory) {
      try { rmSync(tempDirectory, { recursive: true, force: true }); tempDirectory = null; }
      catch { cleanupErrors.push("temporary catalog-release directory could not be removed"); }
    }
    if (adminDb) await adminDb.$disconnect().catch(() => undefined);
    adminDb = null;
  })();
  return cleanupPromise;
}

process.once("SIGINT", () => { void cleanup().finally(() => process.exit(130)); });
process.once("SIGTERM", () => { void cleanup().finally(() => process.exit(143)); });

async function main() {
  let finalStatus: "PASS" | "FAIL" = "FAIL";
  let result: Record<string, unknown> = {};
  let currentCase: string | null = null;
  const bmwOnly = process.argv.includes("--bmw-only");
  const selectedCases = bmwOnly ? EXPECTED_CASES.filter((scenario) => !scenario.mapped) : EXPECTED_CASES;
  const outcomes: Array<{ case: string; status: "PASS"; mapping: string; apiResponseRedacted: boolean; mlCalls: number }> = [];
  try {
    assert.equal(path.resolve(PROJECT), path.resolve("/Users/enessarrafoglu/Desktop/kingsauto-mac-paket"), "run this script only from the King Motors project root");
    const sourceUrl = new URL(process.env.DATABASE_URL ?? "");
    assert.ok(["localhost", "127.0.0.1"].includes(sourceUrl.hostname), "DATABASE_URL must point to local PostgreSQL");
    assert.equal(sourceUrl.port, "5433", "DATABASE_URL must use the local Kings Motors PostgreSQL port");
    assert.equal(sourceUrl.pathname, "/kingsauto", "only the local kingsauto database may be used to create/drop an isolated test database");
    assert.ok((process.env.MODEL_APPROVAL_SECRET ?? "").length >= 32, "existing local model approval key is required for isolated catalog staging");
    assert.ok((process.env.SESSION_SECRET ?? "").length >= 32, "existing local session key is required for idempotent API test requests");

    const catalogBytes = readFileSync(path.join(PROJECT, CANDIDATE_PATH));
    const catalog = JSON.parse(catalogBytes.toString("utf8")) as Catalog;
    assert.equal(catalog.catalogRevision, EXPECTED_REVISION);
    assertCandidateCopies(catalogBytes);
    assert.equal(catalog.variants.length, 3142);
    assert.equal(catalog.combinations.length, 10913);
    const mappedCount = catalog.combinations.filter((item) => item.support?.modelFeatureMappingStatus === "mapped").length;
    const manualCount = catalog.combinations.filter((item) => item.support?.modelFeatureMappingStatus === "not-modeled").length;
    const ambiguousCount = catalog.combinations.filter((item) => item.support?.modelFeatureMappingStatus === "ambiguous").length;
    assert.equal(mappedCount, 8801);
    assert.equal(manualCount, 2112);
    assert.equal(ambiguousCount, 0);

    const metadataPath = path.join(PROJECT, "services/ml-api/models/metadata.json");
    const metadataSha = sha256(readFileSync(metadataPath));
    const evidenceSha = new Set(catalog.combinations.map((item) => item.modelFeatureMappingEvidence?.sourceSha256).filter(Boolean));
    assert.deepEqual([...evidenceSha], [metadataSha], "candidate year-range mapping evidence must use the current corrected ML metadata");
    const modelPath = path.join(PROJECT, "services/ml-api/models/versions/model-609071901fa4de13-cac80db0-c777f37d/price_model.joblib");
    assert.equal(sha256(readFileSync(modelPath)), EXPECTED_MODEL_SHA, "active model artifact changed from the approved SHA-256");

    const mlPython = path.join(PROJECT, "services/ml-api/.venv/bin/python");
    assert.ok(existsSync(mlPython), "existing services/ml-api/.venv Python environment is required");
    const mlVersion = execFileSync(mlPython, ["-c", "import sys; print(sys.version_info.major, sys.version_info.minor)"], { cwd: PROJECT, encoding: "utf8" }).trim();
    const [pythonMajor, pythonMinor] = mlVersion.split(/\s+/).map(Number);
    assert.ok(pythonMajor === 3 && pythonMinor >= 11, "existing ML Python environment must be Python 3.11+");

    const databaseSuffix = randomBytes(4).toString("hex");
    databaseName = `kingsauto_phase9743_${process.pid}_${databaseSuffix}`;
    assert.match(databaseName, /^kingsauto_phase9743_[0-9]+_[a-f0-9]{8}$/);
    adminDb = new PrismaClient({ datasources: { db: { url: sourceUrl.toString() } } });
    const testExists = await adminDb.$queryRaw<Array<{ exists: boolean }>>`SELECT EXISTS(SELECT 1 FROM pg_database WHERE datname = ${databaseName}) AS exists`;
    assert.equal(testExists[0]?.exists, false, "refusing to modify an existing database with the generated test name");
    await adminDb.$executeRawUnsafe(`CREATE DATABASE "${databaseName}"`);
    databaseCreated = true;

    const testUrl = new URL(sourceUrl);
    testUrl.pathname = `/${databaseName}`;
    const testEnv = { ...process.env, DATABASE_URL: testUrl.toString() };
    try {
      execFileSync(path.join(PROJECT, "node_modules/.bin/prisma"), ["migrate", "deploy"], { cwd: PROJECT, env: testEnv, stdio: "ignore" });
    } catch { throw new Error("isolated database migrations failed"); }
    isolatedDb = new PrismaClient({ datasources: { db: { url: testUrl.toString() } } });

    const variantRows = catalog.variants.map((variant) => ({
      id: String(variant.id), catalogRevision: catalog.catalogRevision, brand: String(variant.brand), series: String(variant.series), label: String(variant.label),
      yearFrom: Number(variant.yearFrom), yearTo: variant.yearTo === null ? null : Number(variant.yearTo), bodyType: String(variant.bodyType),
      fuelType: String(variant.fuelType), transmission: String(variant.transmission), engineSize: String(variant.engineSize), enginePower: String(variant.enginePower),
      drivetrain: String(variant.drivetrain), equipmentPackage: String(variant.equipmentPackage)
    }));
    for (let offset = 0; offset < variantRows.length; offset += 500) {
      await isolatedDb.vehicleCatalogVariant.createMany({ data: variantRows.slice(offset, offset + 500) });
    }
    const comboRows = catalog.combinations.map((combination) => ({
      id: String(combination.id), catalogRevision: catalog.catalogRevision, variantId: String(combination.variantId), modelYear: Number(combination.modelYear),
      supportSnapshotId: catalog.supportSnapshot.id, supportStatus: combination.support.status,
      modelFeatureMappingStatus: combination.support.modelFeatureMappingStatus,
      datasetRows: combination.support.datasetRows ?? null, trainingRows: combination.support.trainingRows ?? null
    }));
    for (let offset = 0; offset < comboRows.length; offset += 500) {
      await isolatedDb.vehicleCatalogCombination.createMany({ data: comboRows.slice(offset, offset + 500) as Prisma.VehicleCatalogCombinationCreateManyInput[] });
    }
    assert.equal(await isolatedDb.vehicleCatalogVariant.count(), 3142);
    assert.equal(await isolatedDb.vehicleCatalogCombination.count(), 10913);

    tempDirectory = mkdtempSync(path.join(tmpdir(), "kingsauto-phase9743-"));
    const isolatedMlRoot = path.join(tempDirectory, "ml-service");
    const isolatedMlSource = path.join(isolatedMlRoot, "src");
    const isolatedModels = path.join(isolatedMlRoot, "models");
    const logDirectory = path.join(tempDirectory, "logs");
    mkdirSync(logDirectory, { recursive: true, mode: 0o700 });
    mlStdoutLog = path.join(logDirectory, "ml.stdout.log");
    mlStderrLog = path.join(logDirectory, "ml.stderr.log");
    apiStdoutLog = path.join(logDirectory, "nestjs.stdout.log");
    apiStderrLog = path.join(logDirectory, "nestjs.stderr.log");
    cpSync(path.join(PROJECT, "services/ml-api/src"), isolatedMlSource, { recursive: true, dereference: false });
    mkdirSync(isolatedModels, { recursive: true });
    for (const entry of readdirSync(path.join(PROJECT, "services/ml-api/models"))) {
      if (entry === "catalog-releases" || entry === "canonical-vehicle-catalog.json") continue;
      symlinkSync(path.join(PROJECT, "services/ml-api/models", entry), path.join(isolatedModels, entry));
    }
    writeFileSync(path.join(isolatedModels, "canonical-vehicle-catalog.json"), catalogBytes, { flag: "wx" });
    mkdirSync(path.join(isolatedModels, "catalog-releases"), { mode: 0o700 });
    const isolatedArtifact = path.join(isolatedModels, "versions/model-609071901fa4de13-cac80db0-c777f37d/price_model.joblib");
    const isolatedMetadata = path.join(isolatedModels, "metadata.json");
    const isolatedCanonicalCatalog = path.join(isolatedModels, "canonical-vehicle-catalog.json");
    const isolatedReleaseDirectory = path.join(isolatedModels, "catalog-releases");
    runtimePaths = {
      cwd: realpathSync(isolatedMlRoot),
      python: realpathSync(mlPython),
      app: realpathSync(path.join(isolatedMlSource, "app.py")),
      modelArtifact: realpathSync(isolatedArtifact),
      metadata: realpathSync(isolatedMetadata),
      canonicalCatalog: realpathSync(isolatedCanonicalCatalog),
      writableCatalogReleases: isolatedReleaseDirectory,
      pathsExist: [isolatedArtifact, isolatedMetadata, isolatedCanonicalCatalog, isolatedReleaseDirectory].every(existsSync),
      modelSha256: sha256(readFileSync(isolatedArtifact)),
      metadataSha256: sha256(readFileSync(isolatedMetadata)),
      catalogSha256: sha256(readFileSync(isolatedCanonicalCatalog))
    };
    assert.equal(runtimePaths.pathsExist, true, "isolated ML working paths are incomplete");
    assert.equal(runtimePaths.modelSha256, EXPECTED_MODEL_SHA, "isolated ML model symlink does not resolve to the approved artifact");
    assert.equal(runtimePaths.metadataSha256, metadataSha, "isolated ML metadata does not match verified mapping evidence");
    assert.equal(runtimePaths.catalogSha256, EXPECTED_CATALOG_SHA, "isolated ML canonical catalog is not the approved candidate");
    const mlPort = await freePort();
    let apiPort = await freePort();
    while (apiPort === mlPort) apiPort = await freePort();
    const mlEnv = { ...process.env, MODEL_APPROVAL_SECRET: process.env.MODEL_APPROVAL_SECRET, PYTHONUNBUFFERED: "1" };
    const mlSpawnErrors: string[] = [];
    mlProcess = spawnWithLogs(mlPython, [path.join(isolatedMlSource, "app.py"), "--host", "127.0.0.1", "--port", String(mlPort)], { cwd: isolatedMlRoot, env: mlEnv }, mlStdoutLog, mlStderrLog);
    mlProcess.once("error", (error) => mlSpawnErrors.push(error.message));
    const mlHealth = await waitForJson<{ status: string; catalogRevision: string; availableCatalogRevisions: string[] }>("ML", `http://127.0.0.1:${mlPort}/api/health`, 120000, (health) => typeof health === "object" && health !== null && "status" in health && health.status === "ok" && "catalogRevision" in health && health.catalogRevision === EXPECTED_REVISION, EXPECTED_REVISION, mlProcess, mlStderrLog, mlSpawnErrors);
    const mlMeta = await waitForJson<{ catalogRevision: string; variants: number; combinations: number; modelArtifactSha256: string }>("ML", `http://127.0.0.1:${mlPort}/api/meta`, 20000, (meta) => typeof meta === "object" && meta !== null && "catalogRevision" in meta && meta.catalogRevision === EXPECTED_REVISION, EXPECTED_REVISION, mlProcess, mlStderrLog, mlSpawnErrors);
    assert.equal(mlMeta.variants, 3142);
    assert.equal(mlMeta.combinations, 10913);
    assert.equal(mlMeta.modelArtifactSha256, EXPECTED_MODEL_SHA);
    assert.ok(Array.isArray(mlHealth.availableCatalogRevisions) && mlHealth.availableCatalogRevisions.includes(EXPECTED_REVISION));

    const captures: Capture[] = [];
    proxyServer = makeMlCaptureProxy(mlPort, captures);
    let proxyPort = await freePort();
    while (proxyPort === mlPort || proxyPort === apiPort) proxyPort = await freePort();
    await listen(proxyServer, proxyPort);
    const childEnv = {
      ...process.env,
      DATABASE_URL: testUrl.toString(),
      ML_SERVICE_URL: `http://127.0.0.1:${proxyPort}`,
      PORT: String(apiPort),
      HOST: "127.0.0.1",
      NODE_ENV: "development",
      NODE_PATH: [path.join(PROJECT, "node_modules"), process.env.NODE_PATH].filter(Boolean).join(path.delimiter),
      SESSION_SECRET: randomBytes(32).toString("hex")
    };
    const isolatedApiDist = path.join(tempDirectory, "api-dist");
    mkdirSync(isolatedApiDist, { recursive: true, mode: 0o700 });
    try {
      execFileSync(path.join(PROJECT, "node_modules/.bin/tsc"), [
        "--project", path.join(PROJECT, "apps/api/tsconfig.json"),
        "--outDir", isolatedApiDist,
        "--rootDir", path.join(PROJECT, "apps/api/src"),
        "--incremental", "false"
      ], { cwd: PROJECT, env: childEnv, stdio: "ignore" });
    } catch (error) {
      const details = error && typeof error === "object" && "stderr" in error ? String(error.stderr ?? "") : "";
      throw new Error(`isolated NestJS compile failed: ${redactDiagnostic(details).slice(-3000) || "TypeScript compiler returned a nonzero exit code."}`);
    }
    const apiSpawnErrors: string[] = [];
    apiProcess = spawnWithLogs(process.execPath, [path.join(isolatedApiDist, "main.js")], { cwd: PROJECT, env: childEnv }, apiStdoutLog, apiStderrLog);
    apiProcess.once("error", (error) => apiSpawnErrors.push(error.message));
    const apiHealth = await waitForJson<{ ok: boolean; catalogRevision: string; database: string }>("NestJS API", `http://127.0.0.1:${apiPort}/api/health`, 90000, (health) => typeof health === "object" && health !== null && "ok" in health && health.ok === true && "catalogRevision" in health && health.catalogRevision === EXPECTED_REVISION, EXPECTED_REVISION, apiProcess, apiStderrLog, apiSpawnErrors);
    assert.equal(apiHealth.database, "ready");

    for (const [index, scenario] of selectedCases.entries()) {
      currentCase = scenario.key;
      const { draft, variant, combination } = makeDraft(catalog, scenario, index + 1);
      const beforeCalls = captures.length;
      const response = await fetch(`http://127.0.0.1:${apiPort}/api/applications`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": randomUUID() },
        body: JSON.stringify(draft),
        signal: AbortSignal.timeout(30000)
      });
      assert.equal(response.status, 201, `${scenario.key} application API returned HTTP ${response.status}`);
      const body = await response.json() as ApplicationResponse;
      assert.equal(typeof body.applicationId, "string");
      assert.equal(body.reference, `KNG-MTR-${body.applicationId.toUpperCase()}`);
      assert.equal(body.manualReviewRequired, true, `${scenario.key} must be routed for manual review under the current uncalibrated policies`);
      assert.equal(body.valuation, null, `${scenario.key} customer response must not expose a manual/internal estimate`);
      assert.equal(Object.hasOwn(body, "marketLow"), false);
      assert.equal(Object.hasOwn(body, "marketHigh"), false);

      const saved: SavedApplication = await isolatedDb!.customerApplication.findUniqueOrThrow({
        where: { id: body.applicationId }, include: { vehicle: true, valuation: true }
      });
      assert.equal(saved.vehicle?.catalogRevision, EXPECTED_REVISION);
      assert.equal(saved.vehicle?.catalogCombinationId, combination.id);
      assert.equal(saved.vehicle?.brand, variant.brand);
      assert.equal(saved.vehicle?.model, variant.series);
      assert.equal(saved.vehicle?.modelYear, combination.modelYear);
      assert.equal(saved.vehicle?.trimPackage, variant.label);
      assert.equal(saved.manualReviewRequired, true);

      const newCalls = captures.slice(beforeCalls);
      if (scenario.mapped) {
        assert.equal(newCalls.length, 1, `${scenario.key} must produce exactly one isolated ML request`);
        assert.ok(saved.valuation, `${scenario.key} mapped internal calculation must be stored for authorized review`);
        assert.equal(saved.valuation?.manualReviewRequired, true);
        assert.equal(saved.valuation?.commercialOfferEligible, false);
        const { request, response: mlResponse } = newCalls[0];
        const features = combination.support.modelFeatures;
        assert.equal(request.catalogRevision, EXPECTED_REVISION);
        assert.equal(request.vehicle.catalogCombinationId, combination.id);
        assert.deepEqual(request.vehicle, {
          catalogCombinationId: combination.id,
          brand: variant.brand,
          model: variant.series,
          modelYear: combination.modelYear,
          bodyType: draft.vehicle.bodyType,
          fuelType: variant.fuelType,
          transmission: variant.transmission,
          engineSize: draft.vehicle.engineSize,
          enginePower: draft.vehicle.enginePower,
          trimPackage: variant.label,
          drivetrain: draft.vehicle.drivetrain
        });
        assert.equal(request.kilometre, scenario.mileage);
        assert.equal(request.catalogRevision, mlResponse.catalogRevision);
        assert.equal(request.vehicle.catalogCombinationId, mlResponse.catalogCombinationId);
        assert.ok(features, `${scenario.key} mapped combination must have model features`);
        assert.equal(mlResponse.input.marka, variant.brand);
        assert.equal(mlResponse.input.seri, variant.series);
        assert.equal(mlResponse.input.model, variant.label);
        assert.equal(mlResponse.input.yil, combination.modelYear);
        assert.equal(mlResponse.input.kilometre, scenario.mileage);
        assert.equal(mlResponse.input.kasa_tipi, features.bodyType);
        assert.equal(mlResponse.input.cekis, features.drivetrain);
        assert.equal(mlResponse.input.motor_hacmi, features.engineCc);
        assert.equal(mlResponse.input.motor_gucu, features.enginePowerHp);
        assert.equal(mlResponse.support.snapshotId, catalog.supportSnapshot.id);
        assert.equal(mlResponse.support.trainingRows, combination.support.trainingRows);
        assert.equal(mlResponse.modelArtifactSha256, EXPECTED_MODEL_SHA);
        assert.ok(saved.valuation?.calculationTrace && typeof saved.valuation.calculationTrace === "object");
        outcomes.push({ case: scenario.key, status: "PASS", mapping: "mapped; API request and ML feature echo match candidate catalog", apiResponseRedacted: true, mlCalls: 1 });
      } else {
        assert.equal(newCalls.length, 0, `${scenario.key} must not call ML when catalog mapping is not verified`);
        assert.equal(saved.valuation, null, `${scenario.key} must not persist a numeric valuation when mapping is not verified`);
        outcomes.push({ case: scenario.key, status: "PASS", mapping: "manual; ML not called, numeric valuation absent", apiResponseRedacted: true, mlCalls: 0 });
      }
      currentCase = null;
    }

    const expectedMlCalls = selectedCases.filter((scenario) => scenario.mapped).length;
    assert.equal(captures.length, expectedMlCalls, "only safely mapped vehicles should reach the ML prediction endpoint");
    assert.equal(await isolatedDb.customerApplication.count(), selectedCases.length);
    assert.equal(await isolatedDb.vehicle.count(), selectedCases.length);
    assert.equal(await isolatedDb.valuationResult.count(), expectedMlCalls);
    finalStatus = "PASS";
    result = {
      status: finalStatus,
      testScope: bmwOnly ? "BMW Coupe and Gran Coupe only" : "all five acceptance vehicles",
      isolatedDatabase: databaseName,
      isolatedMlRuntime: "services/ml-api/.venv/bin/python on a temporary localhost-only port",
      isolatedCandidateActivatedForTest: true,
      liveCatalogPublished: false,
      catalogRevision: EXPECTED_REVISION,
      catalogCounts: { variants: 3142, combinations: 10913, mapped: mappedCount, manual: manualCount, ambiguous: ambiguousCount },
      modelArtifactSha256: EXPECTED_MODEL_SHA,
      outcomes
    };
  } catch (error) {
    finalStatus = "FAIL";
    result = {
      status: finalStatus,
      failedCase: currentCase,
      passedCases: outcomes,
      reason: error instanceof Error ? error.message : "isolated acceptance failed",
      ...(runtimePaths ? { isolatedMlPaths: runtimePaths } : {}),
      ...(mlStdoutLog || mlStderrLog ? { mlLogs: { stdout: logTail(mlStdoutLog), stderr: logTail(mlStderrLog) } } : {}),
      ...(apiStdoutLog || apiStderrLog ? { nestjsLogs: { stdout: logTail(apiStdoutLog), stderr: logTail(apiStderrLog) } } : {}),
      liveCatalogPublished: false
    };
  } finally {
    await cleanup();
  }
  if (cleanupErrors.length) {
    finalStatus = "FAIL";
    result = { ...result, status: finalStatus, cleanupErrors };
  }
  console.log(JSON.stringify({ ...result, cleanup: cleanupErrors.length ? "FAIL" : "PASS", mainDatabaseWrites: 0, liveServicesStopped: false, liveCatalogPublished: false }, null, 2));
  if (finalStatus !== "PASS") process.exitCode = 1;
}

void main();
