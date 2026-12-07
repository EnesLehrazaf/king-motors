import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ForbiddenException, UnauthorizedException } from "@nestjs/common";
import { AdminController } from "../apps/api/src/modules/admin/admin.controller";
import { PricingService } from "../apps/api/src/modules/pricing/pricing.service";
import { CatalogService, type CatalogPackage } from "../apps/api/src/modules/catalog/catalog.service";
import { classifyImportRows, parseImportFile, type ImportRow } from "../apps/api/src/modules/catalog/catalog-import";

const base = JSON.parse(readFileSync("services/ml-api/models/catalog-releases/v1-90117e862d7358e4.json", "utf8")) as CatalogPackage;
const service = new CatalogService({} as never) as unknown as { validatePackage(candidate: CatalogPackage, base?: CatalogPackage, appendOnly?: boolean): void };
const controller = new AdminController({} as never, { requireUser: (request: { headers: Record<string, string> }) => {
  const role = request.headers["x-test-role"]; if (!role) throw new UnauthorizedException(); return { id: "test", roles: [role] };
} } as never, {} as never);
const pricing = new PricingService({ validateSelection: async () => ({ manualReviewRequired: true }) } as never);
const row: ImportRow = { brand: "King Test", series: "Model A", label: "1.5 Test", modelYear: 2024, bodyType: "Sedan", fuelType: "Benzin", transmission: "Otomatik", engineSize: "1.5", enginePower: "150 hp", drivetrain: "Önden çekiş", equipmentPackage: "Test", sourceUrl: "https://example.com/catalog", technicalEvidence: "https://example.com/specs", permissionStatus: "verified", permissionEvidence: "Açık kullanım izni" };
function candidateFor(item: ImportRow): CatalogPackage {
  const candidate = structuredClone(base); candidate.catalogRevision = "v1-abcdef0123456789";
  const variantId = `var_${"a".repeat(24)}`; const combinationId = `veh_${"b".repeat(24)}`;
  candidate.variants.push({ id: variantId, brand: item.brand, series: item.series, label: item.label, yearFrom: item.modelYear, yearTo: item.modelYear,
    bodyType: item.bodyType, fuelType: item.fuelType, transmission: item.transmission, engineSize: item.engineSize, enginePower: item.enginePower, drivetrain: item.drivetrain, equipmentPackage: item.equipmentPackage });
  candidate.combinations.push({ id: combinationId, variantId, modelYear: item.modelYear, support: { status: "unavailable", datasetRows: null, trainingRows: null, modelFeatureMappingStatus: "not-modeled", modelFeatures: null } });
  candidate.source = { ...candidate.source, catalogOperation: "append-only-import-v1", importRecords: {
    [variantId]: { sourceUrl: item.sourceUrl, technicalEvidence: item.technicalEvidence, permissionStatus: item.permissionStatus, permissionEvidence: item.permissionEvidence },
    [combinationId]: { sourceUrl: item.sourceUrl, technicalEvidence: item.technicalEvidence, permissionStatus: item.permissionStatus, permissionEvidence: item.permissionEvidence }
  } };
  return candidate;
}

async function main() {
const header = "brand,series,label,modelYear,bodyType,fuelType,transmission,engineSize,enginePower,drivetrain,equipmentPackage,sourceUrl,technicalEvidence,permissionStatus,permissionEvidence\n";
const csv = `${header}${Object.values(row).join(",")}\n`;
const parsed = parseImportFile("sample.csv", Buffer.from(csv));
assert.equal(parsed.length, 1);
assert.equal(classifyImportRows(parsed, base).counts.valid, 1);
const ccCsv = `${header}${Object.values({ ...row, engineSize: "1598 cc" }).join(",")}\n`;
assert.equal(parseImportFile("cc.csv", Buffer.from(ccCsv))[0]!.engineSize, "1.598", "Displacement must be normalized from cc to liters without rounding away source precision.");
const electric: ImportRow = { ...row, brand: "King Electric Test", fuelType: "Elektrik", engineSize: "", enginePower: "100 kW" };
assert.equal(classifyImportRows([electric], base).counts.valid, 1, "Electric vehicles do not have a combustion engine displacement value.");
assert.equal(classifyImportRows([{ ...electric, brand: "King Dual Unit Test", enginePower: "157 kW / 210 hp" }], base).counts.valid, 1, "Dual-unit evidence from the source must be accepted without discarding either unit.");
const malformed = classifyImportRows([{ ...row, bodyType: "", engineSize: "", modelYear: 1885, fuelType: "Benzin (hybrid)" }], base);
assert.equal(malformed.counts.invalid, 1);
assert.match(malformed.rows[0]!.message, /bodyType:.*modelYear:.*engineSize:.*fuelType:/u, "Preview should identify each invalid field and why.");
const jsonParsed = parseImportFile("sample.json", Buffer.from(JSON.stringify({ records: [row] })));
assert.equal(classifyImportRows(jsonParsed, base).counts.valid, 1);
const existing = base.combinations[0]!; const existingVariant = base.variants.find((item) => item.id === existing.variantId)!;
const duplicate: ImportRow = { ...row, brand: existingVariant.brand, series: existingVariant.series, label: existingVariant.label, modelYear: existing.modelYear };
assert.equal(classifyImportRows([duplicate], base).counts.duplicate, 1);
const pending = classifyImportRows([{ ...row, permissionStatus: "pending", permissionEvidence: "" }], base);
assert.equal(pending.counts["permission-pending"], 1);
await assert.rejects(controller.previewCatalogImport(undefined, { headers: {} } as never), UnauthorizedException);
await assert.rejects(controller.previewCatalogImport(undefined, { headers: { "x-test-role": "MANAGER" } } as never), ForbiddenException);
assert.equal(await pricing.estimate({} as never), null, "An unmapped combination must use the existing expert-review path without querying ML.");
const validCandidate = candidateFor(row);
service.validatePackage(validCandidate, base, true);
assert.throws(() => service.validatePackage(candidateFor(duplicate), base, true), /mükerrer/iu);
const deleted = structuredClone(validCandidate); deleted.variants.shift();
assert.throws(() => service.validatePackage(deleted, base, true), /geçersiz|başarısız|bulunamadı|kimlik|içeriği/iu);
const changed = structuredClone(validCandidate); changed.variants.find((item) => item.id === base.variants[0]!.id)!.label = "Değiştirilmiş kayıt";
assert.throws(() => service.validatePackage(changed, base, true), /içeriği değiştirilemez/iu);
const noPermission = structuredClone(validCandidate); const comboId = noPermission.combinations.at(-1)!.id; delete (noPermission.source.importRecords as Record<string, unknown>)[comboId];
assert.throws(() => service.validatePackage(noPermission, base, true), /kullanım izni/iu);
const fakeMl = structuredClone(validCandidate); const newCombo = fakeMl.combinations.at(-1)!; newCombo.support.status = "supported"; newCombo.support.modelFeatureMappingStatus = "mapped";
newCombo.support.modelFeatures = { bodyType: "Sedan", drivetrain: "Önden Çekiş", engineCc: 1498, enginePowerHp: 150 };
assert.throws(() => service.validatePackage(fakeMl, base, true), /not-modeled/iu);
console.log("PASS: CSV/JSON preview classification, OWNER-only import, duplicate/permission gates, valid not-modeled append, expert-review routing, base integrity and fake-ML rejection.");
}
void main();
