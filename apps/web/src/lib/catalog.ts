export type CatalogPackage = {
  schemaVersion: number;
  catalogRevision: string;
  variants: Array<{ id: string; brand: string; series: string; label: string; yearFrom: number; yearTo: number | null; bodyType: string; fuelType: string; transmission: string; engineSize: string; enginePower: string; drivetrain: string; equipmentPackage: string }>;
  combinations: Array<{ id: string; variantId: string; modelYear: number; support: { status: "supported" | "limited" | "sparse" | "unavailable" | "ambiguous" | "not-modeled"; datasetRows: number | null; trainingRows: number | null; modelFeatureMappingStatus: "mapped" | "ambiguous" | "not-modeled"; modelFeatures: { bodyType: string | null; drivetrain: string | null; engineCc: number | null; enginePowerHp: number | null } | null }; verifiedVehicleSpecs?: { engineCc: number; enginePowerPs: number | null; enginePowerHp: number | null; engineSize: string; enginePower: string; bodyType: string; drivetrain: string; source: string; verifiedAt: string } }>;
};

export type VehicleVersion = {
  id: string;
  variantId: string;
  label: string;
  displayLabel: string;
  engineSize: string;
  enginePower: string;
  fuelType: string;
  transmission: string;
  drivetrain: string;
  equipmentPackage: string;
  bodyType: string;
  support: CatalogPackage["combinations"][number]["support"];
  supportWarning: string | null;
  verifiedVehicleSpecs?: CatalogPackage["combinations"][number]["verifiedVehicleSpecs"];
};

export type VehicleSelectionField = "brand" | "modelYear" | "model" | "bodyType" | "fuelType" | "transmission" | "drivetrain";
export type VehicleSelectionFilters = Record<VehicleSelectionField, string>;
export const vehicleSelectionOrder: VehicleSelectionField[] = ["brand", "modelYear", "model", "bodyType", "fuelType", "transmission", "drivetrain"];
export const unspecifiedCatalogFilterValue = "__catalog_unspecified__";

function getSupportWarning(support: VehicleVersion["support"]): string | null {
  if (support.status === "ambiguous") return "Bu araç kombinasyonu için eğitim verisi teknik ayrıntılara göre ayrıştırılamıyor.";
  if (support.status === "not-modeled") return "Araç katalogda doğrulanıyor ancak mevcut ML modelinde bu versiyon için teknik eşleşme yok.";
  if (support.status === "unavailable") return "Bu araç kombinasyonu katalogda doğrulanıyor ancak ML eğitim verisinde örnek bulunmuyor.";
  if (support.status === "sparse") return `Eğitim verisinde yalnızca ${support.trainingRows} kayıt var; tahmin güvenilirliği sınırlı olabilir.`;
  if (support.status === "limited") return `Eğitim verisinde ${support.trainingRows} kayıt var; tahmin güvenilirliği sınırlı olabilir.`;
  return null;
}

export function createCatalogView(catalog: CatalogPackage | null) {
  const variants = catalog?.variants ?? [];
  const combinations = catalog?.combinations ?? [];
  const byId = new Map(variants.map((variant) => [variant.id, variant]));
  const brands = [...new Set(variants.map((variant) => variant.brand))].sort((a, b) => a.localeCompare(b, "tr"));
  const brandCatalog: Record<string, string[]> = Object.fromEntries(brands.map((brand) => [brand, [...new Set(variants.filter((variant) => variant.brand === brand).map((variant) => variant.series))].sort((a, b) => a.localeCompare(b, "tr"))]));
  function getSelectionValue(variant: CatalogPackage["variants"][number], combination: CatalogPackage["combinations"][number], field: VehicleSelectionField): string {
    if (field === "brand") return variant.brand;
    if (field === "model") return variant.series;
    if (field === "modelYear") return String(combination.modelYear);
    const rawValue = field === "bodyType"
      ? combination.verifiedVehicleSpecs?.bodyType ?? variant.bodyType
      : field === "drivetrain"
        ? combination.verifiedVehicleSpecs?.drivetrain ?? variant.drivetrain
        : variant[field];
    return typeof rawValue === "string" && rawValue.trim() ? rawValue : unspecifiedCatalogFilterValue;
  }
  function matchesFilters(variant: CatalogPackage["variants"][number], combination: CatalogPackage["combinations"][number], filters: VehicleSelectionFilters, fields: VehicleSelectionField[]): boolean {
    return fields.every((field) => !filters[field] || getSelectionValue(variant, combination, field) === filters[field]);
  }
  function toVehicleVersion(variant: CatalogPackage["variants"][number], combination: CatalogPackage["combinations"][number]): VehicleVersion {
    const verified = combination.verifiedVehicleSpecs;
    const engineSize = verified?.engineSize ?? variant.engineSize ?? "";
    const enginePower = verified?.enginePower ?? variant.enginePower ?? "";
    const bodyType = verified?.bodyType ?? variant.bodyType ?? "";
    const drivetrain = verified?.drivetrain ?? variant.drivetrain ?? "";
    const fuelType = variant.fuelType ?? "";
    const transmission = variant.transmission ?? "";
    const fullLabel = [variant.label, engineSize, enginePower, fuelType, transmission, bodyType].filter(Boolean).join(" · ");
    return {
      id: combination.id,
      variantId: variant.id,
      label: variant.label,
      displayLabel: fullLabel,
      engineSize,
      enginePower,
      fuelType,
      transmission,
      drivetrain,
      equipmentPackage: variant.equipmentPackage,
      bodyType,
      support: combination.support,
      supportWarning: combination.support.modelFeatureMappingStatus !== "mapped"
        ? "Teknik özellik eşleşmesi doğrulanamadığı için otomatik değer aralığı üretilmez; başvuru uzman değerlendirmesine yönlendirilir."
        : getSupportWarning(combination.support),
      verifiedVehicleSpecs: verified
    };
  }
  function uniqueVersions(entries: VehicleVersion[]): VehicleVersion[] {
    const labelCounts = new Map<string, number>();
    for (const entry of entries) labelCounts.set(entry.displayLabel, (labelCounts.get(entry.displayLabel) ?? 0) + 1);
    return entries.map((entry) => ({
      ...entry,
      displayLabel: (labelCounts.get(entry.displayLabel) ?? 0) > 1 ? `${entry.displayLabel} · ${entry.id.slice(-4)}` : entry.displayLabel
    })).sort((a, b) => a.displayLabel.localeCompare(b.displayLabel, "tr"));
  }
  const selectionOptionsByPrefix = new Map<string, Set<string>>();
  const versionsBySelection = new Map<string, VehicleVersion[]>();
  for (const combination of combinations) {
    const variant = byId.get(combination.variantId);
    if (!variant) continue;
    const values = vehicleSelectionOrder.map((field) => getSelectionValue(variant, combination, field));
    for (let index = 0; index < vehicleSelectionOrder.length; index += 1) {
      const key = JSON.stringify([vehicleSelectionOrder[index], values.slice(0, index)]);
      const options = selectionOptionsByPrefix.get(key) ?? new Set<string>();
      options.add(values[index]!);
      selectionOptionsByPrefix.set(key, options);
    }
    const key = JSON.stringify(values);
    const versions = versionsBySelection.get(key) ?? [];
    versions.push(toVehicleVersion(variant, combination));
    versionsBySelection.set(key, versions);
  }
  function getModelYears(brand: string, model: string): string[] {
    if (!brand || !model) return [];
    return [...new Set(combinations.flatMap((combination) => {
      const variant = byId.get(combination.variantId);
      return variant?.brand === brand && variant.series === model ? [combination.modelYear] : [];
    }))].sort((a, b) => b - a).map(String);
  }
  function getVehicleVersions(brand: string, model: string, modelYear: number): VehicleVersion[] {
    if (!brand || !model || !modelYear) return [];
    return uniqueVersions(combinations.flatMap((combination) => {
      if (combination.modelYear !== modelYear) return [];
      const variant = byId.get(combination.variantId);
      if (!variant || variant.brand !== brand || variant.series !== model) return [];
      return [toVehicleVersion(variant, combination)];
    }));
  }
  function getSelectionOptions(filters: VehicleSelectionFilters, field: VehicleSelectionField): string[] {
    const fieldIndex = vehicleSelectionOrder.indexOf(field);
    const previousFields = vehicleSelectionOrder.slice(0, fieldIndex);
    const prefixValues = previousFields.map((previousField) => filters[previousField]);
    const key = JSON.stringify([field, prefixValues]);
    const indexedOptions = selectionOptionsByPrefix.get(key);
    if (indexedOptions) return [...indexedOptions].sort((a, b) => {
      if (a === unspecifiedCatalogFilterValue) return 1;
      if (b === unspecifiedCatalogFilterValue) return -1;
      return field === "modelYear" ? Number(b) - Number(a) : a.localeCompare(b, "tr");
    });
    const values = combinations.flatMap((combination) => {
      const variant = byId.get(combination.variantId);
      if (!variant || !matchesFilters(variant, combination, filters, previousFields)) return [];
      return [getSelectionValue(variant, combination, field)];
    });
    return [...new Set(values)].sort((a, b) => {
      if (a === unspecifiedCatalogFilterValue) return 1;
      if (b === unspecifiedCatalogFilterValue) return -1;
      return field === "modelYear" ? Number(b) - Number(a) : a.localeCompare(b, "tr");
    });
  }
  function getFilteredVehicleVersions(filters: VehicleSelectionFilters): VehicleVersion[] {
    if (!filters.brand || !filters.modelYear || !filters.model) return [];
    if (vehicleSelectionOrder.every((field) => filters[field])) {
      const key = JSON.stringify(vehicleSelectionOrder.map((field) => filters[field]));
      return uniqueVersions(versionsBySelection.get(key) ?? []);
    }
    const entries = combinations.flatMap((combination) => {
      const variant = byId.get(combination.variantId);
      if (!variant || !matchesFilters(variant, combination, filters, vehicleSelectionOrder)) return [];
      return [toVehicleVersion(variant, combination)];
    });
    return uniqueVersions(entries);
  }
  function reconcileSelection(filters: VehicleSelectionFilters, field: VehicleSelectionField, value: string): VehicleSelectionFilters {
    const nextFilters: VehicleSelectionFilters = { ...filters, [field]: value };
    const changedIndex = vehicleSelectionOrder.indexOf(field);
    for (const childField of vehicleSelectionOrder.slice(changedIndex + 1)) {
      const options = getSelectionOptions(nextFilters, childField);
      if (nextFilters[childField] && !options.includes(nextFilters[childField])) nextFilters[childField] = "";
      const modelChosen = Boolean(nextFilters.brand && nextFilters.modelYear && nextFilters.model);
      if (modelChosen && !nextFilters[childField] && ["bodyType", "fuelType", "transmission", "drivetrain"].includes(childField) && options.length === 1) {
        nextFilters[childField] = options[0]!;
      }
    }
    return nextFilters;
  }
  return { brandCatalog, brands, getModelYears, getVehicleVersions, getSelectionOptions, getFilteredVehicleVersions, reconcileSelection };
}

export const selectOptions = {
  years: Array.from({ length: new Date().getFullYear() + 1 - 1980 + 1 }, (_, index) => String(new Date().getFullYear() + 1 - index)),
  bodyTypes: ["Sedan", "Hatchback", "SUV", "Coupe", "Station Wagon", "Cabrio", "Panelvan"],
  fuelTypes: ["Benzin", "Dizel", "LPG", "Hibrit", "Elektrik"],
  transmissions: ["Manuel", "Otomatik", "Yarı otomatik"],
  engineSizes: ["1.0", "1.2", "1.3", "1.4", "1.5", "1.6", "1.8", "2.0", "2.5", "3.0+"],
  powers: ["75-90 hp", "91-115 hp", "116-140 hp", "141-170 hp", "171-200 hp", "201+ hp"],
  trims: ["Standart", "Comfort", "Elegance", "Icon", "Joy", "Touch", "Urban", "Easy", "Lounge", "Highline", "Comfortline", "AMG", "M Sport", "Titanium", "Style"],
  colors: ["Beyaz", "Siyah", "Gri", "Füme", "Gümüş Gri", "Lacivert", "Mavi", "Kırmızı", "Bordo", "Bej", "Kahverengi", "Yeşil", "Sarı", "Turuncu", "Mor", "Şampanya", "Turkuaz", "Bronz"],
  cities: ["Adana", "Adıyaman", "Afyonkarahisar", "Ağrı", "Aksaray", "Amasya", "Ankara", "Antalya", "Ardahan", "Artvin", "Aydın", "Balıkesir", "Bartın", "Batman", "Bayburt", "Bilecik", "Bingöl", "Bitlis", "Bolu", "Burdur", "Bursa", "Çanakkale", "Çankırı", "Çorum", "Denizli", "Diyarbakır", "Düzce", "Edirne", "Elazığ", "Erzincan", "Erzurum", "Eskişehir", "Gaziantep", "Giresun", "Gümüşhane", "Hakkari", "Hatay", "Iğdır", "Isparta", "İstanbul", "İzmir", "Kahramanmaraş", "Karabük", "Karaman", "Kars", "Kastamonu", "Kayseri", "Kilis", "Kırıkkale", "Kırklareli", "Kırşehir", "Kocaeli", "Konya", "Kütahya", "Malatya", "Manisa", "Mardin", "Mersin", "Muğla", "Muş", "Nevşehir", "Niğde", "Ordu", "Osmaniye", "Rize", "Sakarya", "Samsun", "Siirt", "Sinop", "Sivas", "Şanlıurfa", "Şırnak", "Tekirdağ", "Tokat", "Trabzon", "Tunceli", "Uşak", "Van", "Yalova", "Yozgat", "Zonguldak"]
};

export const equipmentLabels = {
  sunroof: "Sunroof",
  panoramicRoof: "Panoramik tavan",
  leatherSeats: "Deri koltuk",
  heatedSeats: "Isıtmalı koltuk",
  cooledSeats: "Soğutmalı koltuk",
  electricSeats: "Elektrikli koltuk",
  digitalCluster: "Dijital gösterge",
  rearCamera: "Geri görüş kamerası",
  camera360: "360 derece kamera",
  parkingSensor: "Park sensörü",
  adaptiveCruise: "Adaptif hız sabitleme",
  laneAssist: "Şerit takip sistemi",
  blindSpot: "Kör nokta uyarı sistemi",
  premiumAudio: "Premium ses sistemi",
  keyless: "Anahtarsız giriş",
  electricTailgate: "Elektrikli bagaj",
  optionalWheels: "Opsiyonel jant",
  safetyPackages: "Ek güvenlik paketleri"
} as const;

export const partLabels = {
  frontBumper: "Ön tampon",
  rearBumper: "Arka tampon",
  hood: "Motor kaputu",
  trunkLid: "Bagaj kapağı",
  roof: "Tavan",
  rightFrontFender: "Sağ ön çamurluk",
  leftFrontFender: "Sol ön çamurluk",
  rightRearFender: "Sağ arka çamurluk",
  leftRearFender: "Sol arka çamurluk",
  rightFrontDoor: "Sağ ön kapı",
  leftFrontDoor: "Sol ön kapı",
  rightRearDoor: "Sağ arka kapı",
  leftRearDoor: "Sol arka kapı",
  rightRockerPanel: "Sağ marşpiyel",
  leftRockerPanel: "Sol marşpiyel",
  pillars: "Direkler",
  chassis: "Şasi"
} as const;

export const conditionLabels = {
  original: "Orijinal",
  localPaint: "Lokal boyalı",
  painted: "Boyalı",
  replaced: "Değişen",
  damaged: "Hasarlı",
  unknown: "Belirsiz"
} as const;

export const conditionColors = {
  original: "#FFFFFF",
  localPaint: "#F5D66A",
  painted: "#76AEE0",
  replaced: "#E97878",
  damaged: "#B77385",
  unknown: "#F0F3F5"
} as const;
