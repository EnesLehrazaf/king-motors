import {
  directValuationSchema,
  vehicleCatalogCombinations,
  vehicleCatalogRevision,
  vehicleCatalogVariants,
  vehiclePartKeys
} from "../packages/shared/dist/index.js";

// Keep smoke fixtures independent from the running API and its live active-catalog pointer.
const variant = vehicleCatalogVariants.find((item) => item.brand === "Fiat" && item.series === "Egea" && item.label === "1.4 Fire Lounge");
const combination = variant && vehicleCatalogCombinations.find((item) => item.variantId === variant.id && item.modelYear === 2021);
if (!variant || !combination || combination.support.modelFeatureMappingStatus !== "mapped" || !combination.support.modelFeatures) {
  throw new Error("2021 Fiat Egea 1.4 Fire Lounge için doğrulanmış kanonik ML eşlemesi bulunamadı.");
}
const payload = {
  vehicle: {
    catalogRevision: vehicleCatalogRevision,
    catalogCombinationId: combination.id,
    brand: variant.brand,
    model: variant.series,
    modelYear: combination.modelYear,
    bodyType: variant.bodyType,
    fuelType: variant.fuelType,
    transmission: variant.transmission,
    engineSize: variant.engineSize,
    enginePower: variant.enginePower,
    drivetrain: variant.drivetrain,
    trimPackage: variant.label,
    mileage: 100000,
    color: "Siyah",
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
  parts: Object.fromEntries(vehiclePartKeys.map((part) => [part, "original"]))
};

directValuationSchema.parse(payload);
process.stdout.write(JSON.stringify(payload));
