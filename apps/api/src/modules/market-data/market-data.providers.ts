import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { isIP } from "node:net";

export type MarketRecord = Record<string, unknown>;
export type MarketDataProviderKind = "CSV" | "JSON" | "AUTHORIZED_API" | "INTERNAL_SALES" | "MANUAL";

export type ProviderBatch = {
  providerKey: string;
  kind: MarketDataProviderKind;
  inputSha256: string;
  rawInput: Buffer;
  records: MarketRecord[];
};

const MAX_INPUT_BYTES = 25 * 1024 * 1024;
const MAX_RECORDS = 10_000;

function sha256(contents: Buffer | string) {
  return createHash("sha256").update(contents).digest("hex");
}

function parseCsv(text: string): MarketRecord[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
    } else if (char === '"') {
      if (cell.length) throw new Error("CSV has an unexpected quote character");
      quoted = true;
    } else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n") {
      row.push(cell.replace(/\r$/, ""));
      if (row.some((value) => value !== "")) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }
  if (quoted) throw new Error("CSV contains an unclosed quoted field");
  row.push(cell.replace(/\r$/, ""));
  if (row.some((value) => value !== "")) rows.push(row);
  if (!rows.length) throw new Error("CSV is empty");

  const headers = rows[0]!.map((header) => header.trim());
  if (headers.some((header) => !header) || new Set(headers).size !== headers.length) {
    throw new Error("CSV headers must be present and unique");
  }
  const records = rows.slice(1).map((values, rowIndex) => {
    if (values.length !== headers.length) throw new Error(`CSV row ${rowIndex + 2} has an inconsistent column count`);
    return Object.fromEntries(headers.map((header, column) => [header, values[column]]));
  });
  if (!records.length) throw new Error("CSV contains no records");
  return records;
}

function parseJson(text: string): MarketRecord[] {
  const parsed: unknown = JSON.parse(text);
  const records = Array.isArray(parsed) ? parsed : (parsed as { records?: unknown } | null)?.records;
  if (!Array.isArray(records) || records.some((row) => !row || typeof row !== "object" || Array.isArray(row))) {
    throw new Error("JSON must be an array of objects or an object containing a records array");
  }
  if (!records.length) throw new Error("JSON contains no records");
  return records as MarketRecord[];
}

function checkBatch(providerKey: string, kind: MarketDataProviderKind, records: MarketRecord[], rawInput: Buffer): ProviderBatch {
  if (records.length > MAX_RECORDS) throw new Error(`Import exceeds the ${MAX_RECORDS} record limit`);
  if (kind === "INTERNAL_SALES" && records.some((record) => record.sale_price === undefined || record.sale_price === null || record.sale_price === "")) {
    throw new Error("MOTORS sale imports require an explicit realized sale_price for every row");
  }
  return { providerKey, kind, records, inputSha256: sha256(rawInput), rawInput };
}

async function readBoundedResponse(response: Response) {
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_INPUT_BYTES) throw new Error("Authorized API response exceeds the 25 MiB limit");
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > MAX_INPUT_BYTES) {
      await reader.cancel();
      throw new Error("Authorized API response exceeds the 25 MiB limit");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)), length);
}

export async function loadFileProvider(
  path: string,
  kind: "CSV" | "JSON" | "INTERNAL_SALES" | "MANUAL",
  sourceKey: string,
  format: "CSV" | "JSON" = kind === "CSV" ? "CSV" : "JSON"
): Promise<ProviderBatch> {
  const bytes = await readFile(path);
  if (bytes.byteLength > MAX_INPUT_BYTES) throw new Error("Market data import exceeds the 25 MiB input limit");
  return parseProviderContent(bytes.toString("utf8"), format, kind, sourceKey);
}

export function parseProviderContent(content: string, format: "CSV" | "JSON", kind: MarketDataProviderKind, sourceKey: string): ProviderBatch {
  const rawInput = Buffer.from(content, "utf8");
  if (rawInput.byteLength > MAX_INPUT_BYTES) throw new Error("Market data import exceeds the 25 MiB input limit");
  const records = format === "CSV" ? parseCsv(content) : parseJson(content);
  return checkBatch(sourceKey, kind, records, rawInput);
}

export async function loadAuthorizedJsonProvider(
  environment: NodeJS.ProcessEnv = process.env,
  request: typeof fetch = fetch
): Promise<ProviderBatch> {
  if (environment.MARKET_DATA_API_TERMS_APPROVED !== "true" || !environment.MARKET_DATA_API_TERMS_REFERENCE?.trim()) {
    throw new Error("Authorized API import requires explicit contract approval and a terms reference");
  }
  const endpoint = environment.MARKET_DATA_API_URL;
  const token = environment.MARKET_DATA_API_TOKEN;
  const allowedHosts = (environment.MARKET_DATA_API_ALLOWED_HOSTS ?? "").split(",").map((host) => host.trim().toLowerCase()).filter(Boolean);
  if (!endpoint || !token || !allowedHosts.length) throw new Error("Authorized API endpoint, credential, and explicit host allowlist are required");
  const authHeader = environment.MARKET_DATA_API_AUTH_HEADER ?? "Authorization";
  const authScheme = environment.MARKET_DATA_API_AUTH_SCHEME ?? "Bearer";
  if (!/^[A-Za-z0-9-]+$/.test(authHeader) || /[\r\n]/.test(authScheme) || /[\r\n]/.test(token)) {
    throw new Error("Authorized API authentication header configuration is invalid");
  }
  const url = new URL(endpoint);
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:" || url.username || url.password || isIP(host) || !allowedHosts.includes(host) || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) {
    throw new Error("Authorized API endpoint must use a public HTTPS hostname without embedded credentials");
  }
  const response = await request(url, {
    headers: {
      [authHeader]: `${authScheme} ${token}`.trim(),
      accept: "application/json"
    },
    redirect: "manual",
    signal: AbortSignal.timeout(15_000)
  });
  if (response.status >= 300 && response.status < 400) throw new Error("Authorized API redirects are not followed");
  if (!response.ok) throw new Error(`Authorized API returned HTTP ${response.status}`);
  const body = await readBoundedResponse(response);
  const records = parseJson(body.toString("utf8"));
  return checkBatch(environment.MARKET_DATA_API_SOURCE_KEY ?? "authorized-market-api", "AUTHORIZED_API", records, body);
}

export const providerLimits = { maxInputBytes: MAX_INPUT_BYTES, maxRecords: MAX_RECORDS };
