import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  validateCatalogSelection,
  vehicleCatalogCombinations,
  vehicleCatalogRevision,
  vehicleCatalogVariants
} from "../packages/shared/src/vehicle-catalog";

const variant = (brand: string, series: string, label: string) => {
  const result = vehicleCatalogVariants.find((item) => item.brand === brand && item.series === series && item.label === label);
  assert.ok(result, `missing variant ${brand} ${series} ${label}`);
  return result!;
};
const combo = (variantId: string, year: number) => {
  const result = vehicleCatalogCombinations.find((item) => item.variantId === variantId && item.modelYear === year);
  assert.ok(result, `missing combination ${variantId} ${year}`);
  return result!;
};

assert.match(vehicleCatalogRevision, /^v1-[a-f0-9]{16}$/);
assert.equal(vehicleCatalogVariants.length, 3142);
assert.equal(vehicleCatalogCombinations.length, 10913);
assert.equal(new Set(vehicleCatalogVariants.map((item) => item.id)).size, 3142);
assert.equal(new Set(vehicleCatalogCombinations.map((item) => item.id)).size, 10913);
const mappingCounts = vehicleCatalogCombinations.reduce((counts, item) => {
  counts[item.support.modelFeatureMappingStatus] += 1;
  return counts;
}, { mapped: 0, ambiguous: 0, "not-modeled": 0 });
assert.deepEqual(mappingCounts, { mapped: 8801, ambiguous: 0, "not-modeled": 2112 });

const passat = variant("Volkswagen", "Passat", "1.6 TDi BlueMotion Comfortline");
const passat2017 = combo(passat.id, 2017);
assert.deepEqual(passat2017.verifiedVehicleSpecs && {
  cc: passat2017.verifiedVehicleSpecs.engineCc,
  ps: passat2017.verifiedVehicleSpecs.enginePowerPs,
  hp: passat2017.verifiedVehicleSpecs.enginePowerHp,
  body: passat2017.verifiedVehicleSpecs.bodyType
}, { cc: 1598, ps: 120, hp: 118.3584, body: "Sedan" });
assert.equal(passat2017.support.modelFeatureMappingStatus, "mapped");
const passat2016 = combo(passat.id, 2016);
assert.equal(passat2016.support.modelFeatureMappingStatus, "not-modeled", "conflicting 2016 training displacement must not inherit 2017 facts");
assert.equal(passat2016.verifiedVehicleSpecs, undefined, "2017 verified facts must not spill into 2016");

const symbolJoy = variant("Renault", "Symbol", "1.5 dCi Joy");
const symbolAuthentique = variant("Renault", "Symbol", "1.5 dCi Authentique");
const joy2018 = combo(symbolJoy.id, 2018);
const authentique2008 = combo(symbolAuthentique.id, 2008);
assert.notEqual(joy2018.id, authentique2008.id);
assert.equal(joy2018.verifiedVehicleSpecs?.engineCc, 1461);
assert.equal(joy2018.verifiedVehicleSpecs?.enginePowerPs, 90);
assert.equal(authentique2008.modelYear, 2008);
assert.equal(authentique2008.support.modelFeatureMappingStatus, "mapped", "year-range mapping may generalize when exact technical features and training evidence agree");
assert.equal(authentique2008.modelFeatureMappingEvidence?.kind, "unique-training-feature-range-v1");
assert.equal(joy2018.support.modelFeatureMappingStatus, "mapped");
const oldIdWithWrongYear = validateCatalogSelection({
  catalogCombinationId: joy2018.id, brand: symbolJoy.brand, model: symbolJoy.series, modelYear: 2008,
  bodyType: "Sedan", fuelType: symbolJoy.fuelType, transmission: symbolJoy.transmission,
  engineSize: "1.5", enginePower: "90 PS", trimPackage: symbolJoy.label, drivetrain: "Önden Çekiş"
}, symbolJoy, joy2018);
assert.equal(oldIdWithWrongYear, false, "a saved ID cannot survive a year change");

const bmwCoupe = variant("BMW", "4 Serisi", "420d Coupé M Sport");
const bmwGranCoupe = variant("BMW", "4 Serisi", "420d Gran Coupe");
const coupe2015 = combo(bmwCoupe.id, 2015);
const granCoupe2015 = combo(bmwGranCoupe.id, 2015);
assert.equal(coupe2015.verifiedVehicleSpecs?.bodyType, "Coupe");
assert.equal(granCoupe2015.verifiedVehicleSpecs?.bodyType, "Gran Coupe");
assert.equal(bmwGranCoupe.bodyType, "Gran Coupe");
assert.equal(coupe2015.support.modelFeatureMappingStatus, "not-modeled", "2015 BMW engine transition requires manual review");
assert.equal(granCoupe2015.support.modelFeatureMappingStatus, "not-modeled", "Gran Coupe category is not represented safely by this ML model");
assert.equal(vehicleCatalogVariants.some((item) => item.id === "var_2192135e7b965b0299e2980d" && item.label === "420d Gran Coupe Gran Coupe"), false);

const incompleteMapped = vehicleCatalogCombinations.filter((item) => item.support.modelFeatureMappingStatus === "mapped"
  && (!item.support.modelFeatures || [item.support.modelFeatures.bodyType, item.support.modelFeatures.drivetrain, item.support.modelFeatures.engineCc, item.support.modelFeatures.enginePowerHp].some((value) => value == null || value === "Bilinmiyor")));
assert.equal(incompleteMapped.length, 0, "mapped combinations must include all required model features");
assert.equal(vehicleCatalogCombinations.filter((item) => item.support.modelFeatureMappingStatus === "mapped"
  && !item.verifiedVehicleSpecs && !item.modelFeatureMappingEvidence).length, 0, "every mapped combination must carry verified facts or independently checked training-range evidence");

const canonical = readFileSync("packages/shared/src/data/vehicle-catalog.json");
for (const path of ["packages/shared/dist/data/vehicle-catalog.json", "services/ml-api/models/canonical-vehicle-catalog.json"]) {
  assert.deepEqual(readFileSync(path), canonical, `${path} must be byte-identical to the canonical source`);
}

console.log(`Phase 9.7.4.1 catalog regression PASS: ${vehicleCatalogRevision}; 3142 variants / 10913 combinations; 8801 mapped, 2112 manual; per-year conflicts remain gated.`);
