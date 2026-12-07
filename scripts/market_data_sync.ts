#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { PrismaClient } from "@prisma/client";
import { syncMarketDataBatch, recordFailedMarketImport } from "../apps/api/src/modules/market-data/market-data.repository";
import {
  loadAuthorizedJsonProvider,
  loadFileProvider,
  type MarketDataProviderKind,
  type ProviderBatch
} from "../apps/api/src/modules/market-data/market-data.providers";

const ROOT = path.resolve(__dirname, "..");
const GOVERNANCE_ROOT = path.join(ROOT, "services/ml-api/data/governance");
const parser = (args: string[]) => {
  const values = new Map<string, string>();
  for (let index = 0; index < args.length; index += 1) {
    const key = args[index];
    if (!key.startsWith("--") || !args[index + 1] || args[index + 1].startsWith("--")) throw new Error(`Invalid argument near ${key}`);
    values.set(key.slice(2), args[++index]);
  }
  return values;
};

async function loadBatch(options: Map<string, string>): Promise<ProviderBatch> {
  const provider = options.get("provider");
  const file = options.get("file");
  const source = options.get("source");
  const format = (options.get("format") ?? "json").toUpperCase();
  if (provider === "authorized-api") {
    const batch = await loadAuthorizedJsonProvider();
    if (source && source !== batch.providerKey) throw new Error("--source must match MARKET_DATA_API_SOURCE_KEY for authorized API imports");
    return batch;
  }
  if (!file) throw new Error("--file is required for file-based providers");
  if (!source?.trim()) throw new Error("--source is required and must match the source field in every input row");
  if (format !== "CSV" && format !== "JSON") throw new Error("--format must be csv or json");
  const mapping: Record<string, MarketDataProviderKind> = {
    csv: "CSV", json: "JSON", "kingauto-sales": "INTERNAL_SALES", manual: "MANUAL"
  };
  const kind = mapping[provider ?? ""];
  if (!kind) throw new Error("--provider must be csv, json, authorized-api, kingauto-sales, or manual");
  if (provider === "csv" && format !== "CSV") throw new Error("csv provider requires --format csv");
  if (provider === "json" && format !== "JSON") throw new Error("json provider requires --format json");
  return loadFileProvider(file, kind, source, format);
}

async function importAndSync() {
  const options = parser(process.argv.slice(2));
  const prisma = new PrismaClient();
  let runId: string | undefined;
  let batch: ProviderBatch | undefined;
  let providerKey = options.get("source") ?? process.env.MARKET_DATA_API_SOURCE_KEY ?? options.get("provider") ?? "unknown-provider";
  let receivedCount = 0;
  let failureReport: unknown;
  try {
    await prisma.$connect();
    batch = await loadBatch(options);
    providerKey = batch.providerKey;
    receivedCount = batch.records.length;
    const run = await prisma.marketImportRun.create({
      data: { providerKey: batch.providerKey, inputSha256: batch.inputSha256, receivedCount }
    });
    runId = run.id;

    const termsReference = options.get("terms") ?? process.env.MARKET_DATA_API_TERMS_REFERENCE;
    if (batch.kind === "AUTHORIZED_API" && !termsReference?.trim()) throw new Error("--terms or MARKET_DATA_API_TERMS_REFERENCE is required");
    if (batch.records.some((record) => record.source !== batch?.providerKey)) {
      throw new Error("Every record source must match the configured provider source; mixed-source batches must be split by source");
    }

    const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "kingauto-market-import-"));
    const suffix = batch.kind === "CSV" ? ".csv" : ".json";
    const rawInputPath = path.join(temporaryDirectory, `provider-input${suffix}`);
    try {
      await writeFile(rawInputPath, batch.rawInput, { flag: "wx" });
      const python = path.join(ROOT, "services/ml-api/.venv/bin/python");
      const importer = path.join(ROOT, "scripts/data_governance.py");
      let exitCode = 0;
      let importerOutput = "";
      try {
        importerOutput = execFileSync(python, [importer, "import", rawInputPath], {
          cwd: ROOT,
          encoding: "utf8",
          maxBuffer: 10 * 1024 * 1024,
          stdio: ["ignore", "pipe", "pipe"]
        });
      } catch (error) {
        const childError = error as NodeJS.ErrnoException & { status?: number };
        if (childError.status !== 2) throw error;
        exitCode = childError.status;
        importerOutput = String(childError.stdout ?? "");
      }

      const importReport = JSON.parse(importerOutput) as Record<string, unknown>;
      failureReport = importReport;
      const datasetVersion = String(importReport.dataset_version ?? "");
      if (!datasetVersion || importReport.input_sha256 !== batch.inputSha256) throw new Error("Phase 2 import report does not match this input SHA-256");
      const reportPath = path.resolve(GOVERNANCE_ROOT, String(importReport.report_path ?? ""));
      if (!reportPath.startsWith(`${GOVERNANCE_ROOT}${path.sep}`)) throw new Error("Phase 2 importer returned an invalid report path");
      if (Number(importReport.accepted_records ?? 0) === 0) {
        throw new Error(`Phase 2 rejected every market record (${Number(importReport.rejected_records ?? 0)} rejected)`);
      }
      const versionDirectory = path.join(GOVERNANCE_ROOT, "versions", datasetVersion);
      const normalizedRecords = (await readFile(path.join(versionDirectory, "records.jsonl"), "utf8"))
        .split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as ProviderBatch["records"][number]);
      const priorRejected = Array.isArray(importReport.rejected)
        ? importReport.rejected as Array<{ row: number; reason: string }>
        : [];
      if (!normalizedRecords.length) throw new Error("Phase 2 rejected every market record; see its import report");

      const result = await syncMarketDataBatch(prisma, {
        ...batch,
        records: normalizedRecords
      }, {
        runId,
        receivedCount,
        priorRejected,
        termsReference,
        sourceDisplayName: options.get("name")
      });
      console.log(JSON.stringify({ ...result, datasetVersion, phase2RejectedRecords: Number(importReport.rejected_records ?? 0), phase2ExitCode: exitCode }, null, 2));
    } finally {
      await rm(temporaryDirectory, { recursive: true, force: true });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Market data import failed";
    if (runId) {
      await recordFailedMarketImport(prisma, {
        runId,
        providerKey,
        inputSha256: batch?.inputSha256 ?? null,
        receivedCount,
        errorMessage: message,
        report: failureReport
      }).catch(() => undefined);
    }
    if (!runId) {
      await recordFailedMarketImport(prisma, {
        providerKey,
        inputSha256: batch?.inputSha256 ?? null,
        receivedCount,
        errorMessage: message,
        report: failureReport
      }).catch(() => undefined);
    }
    console.error(`Market import failed: ${message}`);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

void importAndSync().catch((error: unknown) => {
  console.error(`Market import failed before database logging: ${error instanceof Error ? error.message : "unknown error"}`);
  process.exitCode = 1;
});
