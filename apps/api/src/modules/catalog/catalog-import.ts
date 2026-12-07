import { BadRequestException } from "@nestjs/common";
import { createHash } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import type { CatalogPackage } from "./catalog.service";

export const IMPORT_MAX_BYTES = 8 * 1024 * 1024;
export const IMPORT_MAX_ROWS = 5000;
export type ImportRow = {
  brand: string; series: string; label: string; modelYear: number; bodyType: string; fuelType: string;
  transmission: string; engineSize: string; enginePower: string; drivetrain: string; equipmentPackage: string;
  sourceUrl: string; technicalEvidence: string; permissionStatus: string; permissionEvidence: string;
};
export type ImportResult = { rows: Array<{ index: number; status: "valid" | "invalid" | "duplicate" | "permission-pending"; message: string; record: ImportRow }>; counts: Record<"valid" | "invalid" | "duplicate" | "permission-pending", number> };
const headers = ["brand", "series", "label", "modelYear", "bodyType", "fuelType", "transmission", "engineSize", "enginePower", "drivetrain", "equipmentPackage", "sourceUrl", "technicalEvidence", "permissionStatus", "permissionEvidence"] as const;
const allowedValues = {
  bodyType: new Set(["Cabrio", "Coupe", "Gran Coupe", "Hatchback", "Panelvan", "SUV", "Sedan", "Station Wagon"]),
  fuelType: new Set(["Benzin", "Dizel", "Elektrik", "Hibrit", "LPG"]),
  transmission: new Set(["Manuel", "Otomatik", "Yarı otomatik"]),
  drivetrain: new Set(["Arkadan itiş", "Dört çeker", "Önden çekiş"]),
} as const;

function text(value: unknown): string { return typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : ""; }
function normalize(value: string): string { return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("tr-TR").replace(/ı/g, "i").replace(/[^a-z0-9]+/g, ""); }
function decodeXml(value: string): string { return value.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16))); }
function safeZipEntries(bytes: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>(); let eocd = -1;
  for (let i = Math.max(0, bytes.length - 65557); i <= bytes.length - 22; i++) if (bytes.readUInt32LE(i) === 0x06054b50) eocd = i;
  if (eocd < 0 || bytes.readUInt16LE(eocd + 4) !== 0 || bytes.readUInt16LE(eocd + 6) !== 0) throw new BadRequestException("XLSX dosyasının ZIP yapısı geçersiz veya çok diskli.");
  const count = bytes.readUInt16LE(eocd + 10); const centralSize = bytes.readUInt32LE(eocd + 12); let cursor = bytes.readUInt32LE(eocd + 16); let totalExpanded = 0;
  if (count > 200 || centralSize > IMPORT_MAX_BYTES || cursor + centralSize > eocd) throw new BadRequestException("XLSX yapısı güvenli sınırı aşıyor.");
  for (let i = 0; i < count; i++) {
    if (bytes.readUInt32LE(cursor) !== 0x02014b50) throw new BadRequestException("XLSX merkez dizini bozuk.");
    const flags = bytes.readUInt16LE(cursor + 8); const method = bytes.readUInt16LE(cursor + 10); const compressed = bytes.readUInt32LE(cursor + 20); const uncompressed = bytes.readUInt32LE(cursor + 24);
    const nameLength = bytes.readUInt16LE(cursor + 28); const extraLength = bytes.readUInt16LE(cursor + 30); const commentLength = bytes.readUInt16LE(cursor + 32); const localOffset = bytes.readUInt32LE(cursor + 42);
    const name = bytes.toString("utf8", cursor + 46, cursor + 46 + nameLength);
    if (flags & 1 || (method !== 0 && method !== 8) || uncompressed > 16 * 1024 * 1024 || (compressed === 0 && uncompressed > 0) || uncompressed > compressed * 200 + 1024 * 1024 || name.startsWith("/") || name.split("/").includes("..")) throw new BadRequestException("XLSX içeriği güvenli dosya sınırlarını aşıyor.");
    if (bytes.readUInt32LE(localOffset) !== 0x04034b50) throw new BadRequestException("XLSX yerel dosya başlığı bozuk.");
    const localNameLength = bytes.readUInt16LE(localOffset + 26); const localExtraLength = bytes.readUInt16LE(localOffset + 28); const start = localOffset + 30 + localNameLength + localExtraLength;
    const packed = bytes.subarray(start, start + compressed); const raw = method === 0 ? Buffer.from(packed) : inflateRawSync(packed, { maxOutputLength: 16 * 1024 * 1024 });
    if (raw.length !== uncompressed) throw new BadRequestException("XLSX içeriğinin uzunluk doğrulaması başarısız.");
    totalExpanded += raw.length; if (totalExpanded > 24 * 1024 * 1024) throw new BadRequestException("XLSX toplam açılmış içerik boyutu sınırı aşıyor.");
    entries.set(name, raw); cursor += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}
function parseXlsx(bytes: Buffer): Array<Record<string, unknown>> {
  const files = safeZipEntries(bytes);
  if ([...files.keys()].some((name) => /vbaProject|externalLinks|connections\.xml/i.test(name)) || !files.has("xl/workbook.xml")) throw new BadRequestException("Makro, dış bağlantı veya geçersiz çalışma kitabı içeren XLSX kabul edilmez.");
  const workbook = files.get("xl/workbook.xml")!.toString("utf8");
  const firstSheet = workbook.match(/<sheet\b[^>]*\bname="([^"]+)"[^>]*\br:id="([^"]+)"/);
  if (!firstSheet) throw new BadRequestException("XLSX içinde çalışma sayfası bulunamadı.");
  const rels = files.get("xl/_rels/workbook.xml.rels")?.toString("utf8") ?? "";
  const rel = new RegExp(`<Relationship\\b(?=[^>]*\\bId="${firstSheet[2]}" )[^>]*\\bTarget="([^"]+)"`).exec(rels)
    ?? new RegExp(`<Relationship\\b(?=[^>]*\\bId="${firstSheet[2]}")[^>]*\\bTarget="([^"]+)"`).exec(rels);
  if (!rel) throw new BadRequestException("XLSX çalışma sayfası bağlantısı geçersiz.");
  const relTarget = rel[1]!;
  const target = relTarget.replace(/^\//, "").startsWith("xl/") ? relTarget.replace(/^\//, "") : `xl/${relTarget.replace(/^\.\.\//, "")}`;
  const sheet = files.get(target)?.toString("utf8"); if (!sheet || /<f(?:\s|>)/i.test(sheet)) throw new BadRequestException("XLSX formül içeriyor veya sayfa okunamıyor; yalnızca sabit değerli hücrelere izin verilir.");
  const shared: string[] = []; const sharedXml = files.get("xl/sharedStrings.xml")?.toString("utf8") ?? "";
  for (const si of sharedXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) shared.push([...si[1]!.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => decodeXml(m[1]!)).join(""));
  const matrix: string[][] = [];
  for (const row of sheet.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells: string[] = [];
    for (const cell of row[1]!.matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
      const attributes = cell[1]!; const content = cell[2]!;
      const ref = /\br="([A-Z]+)\d+"/.exec(attributes)?.[1]; if (!ref) continue;
      let col = 0; for (const char of ref) col = col * 26 + char.charCodeAt(0) - 64; const index = col - 1;
      const value = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(content)?.[1] ?? [...content.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => decodeXml(m[1]!)).join("");
      cells[index] = attributes.includes('t="s"') ? shared[Number(value)] ?? "" : decodeXml(value);
    }
    matrix.push(cells);
  }
  if (matrix.length < 2) throw new BadRequestException("XLSX başlık satırı veya veri kaydı bulunamadı.");
  const names = matrix[0]!.map((v) => normalize(v ?? "")); const indexes = headers.map((key) => names.indexOf(normalize(key)));
  if (new Set(names).size !== names.length) throw new BadRequestException("XLSX başlıklarında tekrar var.");
  if (indexes.some((n) => n < 0)) throw new BadRequestException("XLSX başlıkları örnek şablonla eşleşmiyor.");
  return matrix.slice(1).filter((row) => row.some((value) => value?.trim())).map((row) => Object.fromEntries(headers.map((key, i) => [key, row[indexes[i]!] ?? ""])));
}
function parseCsv(input: string): Array<Record<string, unknown>> {
  input = input.replace(/^\uFEFF/, "");
  const rows: string[][] = []; let row: string[] = []; let cell = ""; let quoted = false;
  for (let i = 0; i < input.length; i++) { const ch = input[i]; if (quoted) { if (ch === '"' && input[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch; } else if (ch === '"' && !cell) quoted = true; else if (ch === ",") { row.push(cell); cell = ""; } else if (ch === "\n" || ch === "\r") { if (ch === "\r" && input[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; } else cell += ch; }
  if (quoted) throw new BadRequestException("CSV içinde kapanmamış tırnak var."); if (cell || row.length) { row.push(cell); rows.push(row); }
  if (rows.length < 2) throw new BadRequestException("CSV başlık veya veri satırı içermiyor.");
  const names = rows[0]!.map(normalize); const indexes = headers.map((key) => names.indexOf(normalize(key)));
  if (new Set(names).size !== names.length) throw new BadRequestException("CSV başlıklarında tekrar var.");
  if (indexes.some((n) => n < 0)) throw new BadRequestException("CSV başlıkları örnek şablonla eşleşmiyor.");
  return rows.slice(1).filter((r) => r.some((value) => value.trim())).map((r) => Object.fromEntries(headers.map((key, i) => [key, r[indexes[i]!] ?? ""])));
}
export function parseImportFile(name: string, bytes: Buffer): ImportRow[] {
  if (!bytes.length || bytes.length > IMPORT_MAX_BYTES) throw new BadRequestException("Aktarım dosyası boş veya 8 MiB sınırını aşıyor.");
  let raw: Array<Record<string, unknown>>;
  const ext = name.toLowerCase().split(".").pop();
  try {
    if (ext === "csv") raw = parseCsv(bytes.toString("utf8"));
    else if (ext === "json") { const parsed: unknown = JSON.parse(bytes.toString("utf8")); raw = Array.isArray(parsed) ? parsed as Array<Record<string, unknown>> : parsed && typeof parsed === "object" && Array.isArray((parsed as { records?: unknown }).records) ? (parsed as { records: Array<Record<string, unknown>> }).records : []; }
    else if (ext === "xlsx") raw = parseXlsx(bytes);
    else throw new BadRequestException("Yalnızca .xlsx, .csv veya .json dosyaları desteklenir.");
  } catch (error) { if (error instanceof BadRequestException) throw error; throw new BadRequestException("Aktarım dosyası güvenli biçimde okunamadı."); }
  if (!raw.length || raw.length > IMPORT_MAX_ROWS) throw new BadRequestException(`Aktarım 1–${IMPORT_MAX_ROWS} kayıt içermelidir.`);
  return raw.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new BadRequestException("JSON satırları nesne biçiminde olmalıdır.");
    if (ext === "json" && Object.keys(item).some((key) => !headers.includes(key as typeof headers[number]))) throw new BadRequestException("JSON satırında şablonda tanımlanmamış alan var.");
    if (ext === "json" && headers.some((key) => key !== "modelYear" && item[key] !== undefined && typeof item[key] !== "string")) throw new BadRequestException("JSON teknik alanları metin, modelYear ise sayı veya metin olmalıdır.");
    if (Object.values(item).some((value) => typeof value === "string" && value.length > 512)) throw new BadRequestException("Bir hücre 512 karakter sınırını aşıyor.");
    const record = Object.fromEntries(headers.map((key) => {
      if (key === "modelYear") return [key, Number(item[key])];
      const value = text(item[key]);
      if (key === "engineSize") {
        const cc = /^(\d+(?:\.\d+)?)\s*cc$/i.exec(value);
        if (cc) return [key, (Number(cc[1]) / 1000).toFixed(3).replace(/0+$/, "").replace(/\.$/, "")];
        return [key, value.replace(/\s*(?:L|litres?)$/i, "").trim()];
      }
      return [key, value];
    })) as unknown as ImportRow;
    return record;
  });
}
function identity(row: ImportRow): string { return [row.brand, row.series, row.label, String(row.modelYear), row.bodyType, row.fuelType, row.transmission, row.engineSize, row.enginePower, row.drivetrain, row.equipmentPackage].map(normalize).join("|"); }
function coreIdentity(row: ImportRow): string { return [row.brand, row.series, row.label, String(row.modelYear)].map(normalize).join("|"); }
function validHttps(value: string): boolean { try { return new URL(value).protocol === "https:" && Boolean(new URL(value).hostname); } catch { return false; } }
export function classifyImportRows(rows: ImportRow[], active: CatalogPackage): ImportResult {
  const known = new Set<string>(); const knownCore = new Set<string>();
  const combinations = new Set(active.combinations.map((c) => { const v = active.variants.find((item) => item.id === c.variantId)!; const row = { ...v, modelYear: c.modelYear } as unknown as ImportRow; knownCore.add(coreIdentity(row)); return identity(row); }));
  const result: ImportResult = { rows: [], counts: { valid: 0, invalid: 0, duplicate: 0, "permission-pending": 0 } };
  rows.forEach((record, offset) => {
    let status: ImportResult["rows"][number]["status"] = "valid"; let message = "Kaynak ve kullanım izni kanıtı doğrulanmaya hazır.";
    const fieldErrors: string[] = [];
    for (const key of ["brand", "series", "label", "bodyType", "fuelType", "transmission", "enginePower", "drivetrain"] as const) {
      if (!record[key].trim()) fieldErrors.push(`${key}: zorunlu alan boş`);
    }
    if (!Number.isInteger(record.modelYear) || record.modelYear < 1886 || record.modelYear > 2100) fieldErrors.push("modelYear: 1886–2100 arasında tam sayı olmalı");
    if (record.fuelType === "Elektrik") {
      if (record.engineSize.trim()) fieldErrors.push("engineSize: Elektrik araçta motor hacmi alanı boş bırakılmalı");
    } else if (!record.engineSize.trim()) fieldErrors.push("engineSize: elektrikli olmayan araçlarda motor hacmi zorunlu");
    else if (!/^\d+(?:\.\d+)?$/.test(record.engineSize)) fieldErrors.push("engineSize: litre cinsinden sayı girin (ör. 1.6); cc değeri otomatik olarak litreye çevrilir");
    if (record.enginePower.trim() && !/^\d+(?:\.\d+)?\s*(?:hp|kw)(?:\s*\/\s*\d+(?:\.\d+)?\s*(?:hp|kw))?$/i.test(record.enginePower)) fieldErrors.push("enginePower: değer hp veya kW birimiyle girilmeli (ör. 150 hp, 100 kW, 157 kW / 210 hp)");
    for (const key of ["bodyType", "fuelType", "transmission", "drivetrain"] as const) {
      if (record[key].trim() && !allowedValues[key].has(record[key] as never)) fieldErrors.push(`${key}: katalogda kabul edilen değerlerden biri kullanılmalı`);
    }
    if (!validHttps(record.sourceUrl)) fieldErrors.push("sourceUrl: geçerli HTTPS URL gerekli");
    if (!validHttps(record.technicalEvidence)) fieldErrors.push("technicalEvidence: geçerli HTTPS URL gerekli");
    if (fieldErrors.length) { status = "invalid"; message = fieldErrors.join("; "); }
    else if (known.has(identity(record)) || combinations.has(identity(record)) || knownCore.has(coreIdentity(record))) { status = "duplicate"; message = "Aynı marka/model/yıl/versiyon mevcut veya teknik alanları farklı bir kayıtla çakışıyor."; }
    else if (record.permissionStatus !== "verified" || !record.permissionEvidence.trim()) { status = "permission-pending"; message = "Açık kullanım izni kanıtı eksik; proposal ve yayına alınamaz."; known.add(identity(record)); knownCore.add(coreIdentity(record)); }
    else { known.add(identity(record)); knownCore.add(coreIdentity(record)); }
    result.rows.push({ index: offset + 2, status, message, record }); result.counts[status]++;
  });
  return result;
}
export function importFingerprint(baseRevision: string, activeSha: string, bytes: Buffer): string { return createHash("sha256").update(`${baseRevision}\n${activeSha}\n${createHash("sha256").update(bytes).digest("hex")}`).digest("hex"); }
export function importRowsForProposal(result: ImportResult): ImportRow[] { return result.rows.filter((row) => row.status === "valid").map((row) => row.record); }
