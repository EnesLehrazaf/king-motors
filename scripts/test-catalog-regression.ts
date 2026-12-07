import assert from "node:assert/strict";
import {
  findMatchingCatalogCombination,
  getCatalogCombination,
  getCatalogVariant,
  validateCatalogSelection,
  vehicleCatalogCombinations,
  vehicleCatalogRevision,
  vehicleCatalogVariants,
} from "../packages/shared/src/vehicle-catalog";

assert.equal(new Set(vehicleCatalogVariants.map((item) => item.id)).size, vehicleCatalogVariants.length, "variant IDs must be unique");
assert.equal(new Set(vehicleCatalogCombinations.map((item) => item.id)).size, vehicleCatalogCombinations.length, "combination IDs must be unique");
assert.ok(vehicleCatalogRevision.length > 0);

function findFiatEgea(label: string, year: number) {
  const variants = vehicleCatalogVariants.filter((item) => item.brand === "Fiat"
    && item.series === "Egea"
    && item.label === label
    && item.fuelType === "Benzin"
    && item.transmission === "Manuel"
    && item.bodyType === "Sedan");
  assert.equal(variants.length, 1, `expected one verified Fiat Egea ${label} variant`);
  const variant = variants[0]!;
  const combination = vehicleCatalogCombinations.find((item) => item.variantId === variant.id && item.modelYear === year);
  assert.ok(combination, `missing exact ${year} ${label} combination`);
  return { variant, combination: combination! };
}

for (const year of [2020, 2021]) {
  for (const label of ["1.4 Fire Easy", "1.4 Fire Urban", "1.4 Fire Lounge"]) {
    const { variant, combination } = findFiatEgea(label, year);
    const selection = {
      catalogCombinationId: combination.id,
      brand: variant.brand,
      model: variant.series,
      modelYear: year,
      bodyType: variant.bodyType,
      fuelType: variant.fuelType,
      transmission: variant.transmission,
      engineSize: variant.engineSize,
      enginePower: variant.enginePower,
      trimPackage: variant.label,
      drivetrain: variant.drivetrain,
    };
    assert.equal(validateCatalogSelection(selection, variant, combination), true);
    assert.equal(findMatchingCatalogCombination(selection)?.id, combination.id);
    assert.ok(combination.support.status);
    assert.equal(combination.support.trainingRows === 0, combination.support.status === "unavailable");
    assert.ok(combination.support.modelFeatureMappingStatus === "mapped" || combination.support.status === "not-modeled");
    assert.equal(getCatalogCombination(combination.id)?.variantId, variant.id);
    assert.equal(getCatalogVariant(variant.id)?.label, label);
    assert.equal(validateCatalogSelection({ ...selection, modelYear: year + 1 }, variant, combination), false, "year mismatch must reject");
    assert.equal(validateCatalogSelection({ ...selection, trimPackage: "unverified trim" }, variant, combination), false, "trim mismatch must reject");
    assert.equal(validateCatalogSelection({ ...selection, enginePower: "999 hp" }, variant, combination), false, "technical mismatch must reject");
  }
}

assert.equal(findMatchingCatalogCombination({
  brand: "Fiat", model: "Egea", modelYear: 2021, bodyType: "Sedan", fuelType: "Benzin", transmission: "Manuel",
  engineSize: "1.4", enginePower: "95 hp", trimPackage: "unverified trim", drivetrain: "Önden çekiş",
}), undefined, "unknown trim and wrong technical combination must not fallback");

console.log(`Catalog regression PASS: ${vehicleCatalogVariants.length} variants, ${vehicleCatalogCombinations.length} year combinations, Fiat Egea Easy/Urban/Lounge 2020/2021 exact-match checks.`);
