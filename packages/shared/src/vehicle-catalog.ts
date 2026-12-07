import catalogData from "./data/vehicle-catalog.json" with { type: "json" };
import { z } from "zod";

export const vehicleCatalogRevision = catalogData.catalogRevision;

export const catalogSupportStatusValues = ["supported", "limited", "sparse", "unavailable", "ambiguous", "not-modeled"] as const;
export const catalogSupportStatusSchema = z.enum(catalogSupportStatusValues);
export type CatalogSupportStatus = (typeof catalogSupportStatusValues)[number];

export type VehicleCatalogSupport = {
  status: CatalogSupportStatus;
  datasetRows: number | null;
  trainingRows: number | null;
  modelFeatureMappingStatus: "mapped" | "ambiguous" | "not-modeled";
  modelFeatures: { bodyType: string | null; drivetrain: string | null; engineCc: number | null; enginePowerHp: number | null } | null;
};

export type VehicleCatalogVariant = {
  id: string;
  brand: string;
  series: string;
  label: string;
  yearFrom: number;
  yearTo: number | null;
  bodyType: string;
  fuelType: string;
  transmission: string;
  engineSize: string;
  enginePower: string;
  drivetrain: string;
  equipmentPackage: string;
};

export type VehicleCatalogCombination = {
  id: string;
  variantId: string;
  modelYear: number;
  support: VehicleCatalogSupport;
  verifiedVehicleSpecs?: {
    engineCc: number;
    enginePowerPs: number | null;
    enginePowerHp: number | null;
    engineSize: string;
    enginePower: string;
    bodyType: string;
    drivetrain: string;
    source: string;
    verifiedAt: string;
  };
  modelFeatureMappingEvidence?: {
    kind: "unique-training-feature-range-v1";
    source: "training-metadata";
    sourceSha256: string;
    metadataLabel: string;
    metadataYearFrom: number;
    metadataYearTo: number;
    catalogYearFrom: number;
    catalogYearTo: number;
    optionCount: 1;
    trainingRowsInRange: number;
  };
};

export type CatalogVehicleSelection = {
  catalogCombinationId: string;
  brand: string;
  model: string;
  modelYear: number;
  bodyType: string;
  fuelType: string;
  transmission: string;
  engineSize: string;
  enginePower: string;
  trimPackage: string;
  drivetrain: string;
};

export const vehicleCatalogVariants = catalogData.variants as VehicleCatalogVariant[];
export const vehicleCatalogCombinations = catalogData.combinations as VehicleCatalogCombination[];
export const vehicleCatalogSupportSnapshot = catalogData.supportSnapshot;

const variantsById = new Map(vehicleCatalogVariants.map((variant) => [variant.id, variant]));
const combinationsById = new Map(vehicleCatalogCombinations.map((combination) => [combination.id, combination]));

export const vehicleCatalogBrands = [...new Set(vehicleCatalogVariants.map((variant) => variant.brand))].sort((a, b) => a.localeCompare(b, "tr"));

export const verifiedVehicleCatalog: Record<string, Record<string, VehicleCatalogVariant[]>> = {};
for (const variant of vehicleCatalogVariants) {
  const models = verifiedVehicleCatalog[variant.brand] ?? (verifiedVehicleCatalog[variant.brand] = {});
  const series = models[variant.series] ?? (models[variant.series] = []);
  series.push(variant);
}

export function getCatalogVariant(variantId: string): VehicleCatalogVariant | undefined {
  return variantsById.get(variantId);
}

export function getCatalogCombination(combinationId: string): VehicleCatalogCombination | undefined {
  return combinationsById.get(combinationId);
}

export function getCombinationVariant(combination: VehicleCatalogCombination): VehicleCatalogVariant | undefined {
  return variantsById.get(combination.variantId);
}

export function getCatalogSupportWarning(support: VehicleCatalogSupport): string | null {
  if (support.status === "ambiguous") return "Bu araç kombinasyonu için eğitim verisi teknik ayrıntılara göre ayrıştırılamıyor.";
  if (support.status === "not-modeled") return "Araç katalogda doğrulanıyor ancak mevcut ML modelinde bu versiyon için teknik eşleşme yok.";
  if (support.status === "unavailable") return "Bu araç kombinasyonu katalogda doğrulanıyor ancak ML eğitim verisinde örnek bulunmuyor.";
  if (support.status === "sparse") return `Eğitim verisinde yalnızca ${support.trainingRows} kayıt var; tahmin güvenilirliği sınırlı olabilir.`;
  if (support.status === "limited") return `Eğitim verisinde ${support.trainingRows} kayıt var; tahmin güvenilirliği sınırlı olabilir.`;
  return null;
}

export function validateCatalogSelection(selection: CatalogVehicleSelection, variant: VehicleCatalogVariant, combination: VehicleCatalogCombination): boolean {
  const verified = combination.verifiedVehicleSpecs;
  return combination.id === selection.catalogCombinationId
    && combination.variantId === variant.id
    && combination.modelYear === selection.modelYear
    && variant.brand === selection.brand
    && variant.series === selection.model
    && variant.label === selection.trimPackage
    && (verified?.bodyType ?? variant.bodyType) === selection.bodyType
    && variant.fuelType === selection.fuelType
    && variant.transmission === selection.transmission
    && (verified?.engineSize ?? variant.engineSize) === selection.engineSize
    && (verified?.enginePower ?? variant.enginePower) === selection.enginePower
    && (verified?.drivetrain ?? variant.drivetrain) === selection.drivetrain;
}

export function findMatchingCatalogCombination(selection: Omit<CatalogVehicleSelection, "catalogCombinationId">): VehicleCatalogCombination | undefined {
  const matches = vehicleCatalogCombinations.filter((combination) => {
    const variant = variantsById.get(combination.variantId);
    const verified = combination.verifiedVehicleSpecs;
    return Boolean(variant
      && combination.modelYear === selection.modelYear
      && variant.brand === selection.brand
      && variant.series === selection.model
      && variant.label === selection.trimPackage
      && (verified?.bodyType ?? variant.bodyType) === selection.bodyType
      && variant.fuelType === selection.fuelType
      && variant.transmission === selection.transmission
      && (verified?.engineSize ?? variant.engineSize) === selection.engineSize
      && (verified?.enginePower ?? variant.enginePower) === selection.enginePower
      && (verified?.drivetrain ?? variant.drivetrain) === selection.drivetrain);
  });
  return matches.length === 1 ? matches[0] : undefined;
}
