import { partConditionValues, vehiclePartKeys, type PartCondition, type VehiclePartKey } from "./vehicle-parts.js";

export type DamageCategory = "cosmetic" | "structural-adjacent" | "structural";
export type StructuralRisk = "low" | "medium" | "high";
export type VehiclePartMetadata = { label: string; zone: string; category: DamageCategory; structuralRisk: StructuralRisk };

// General triage classification only. It does not replace model-specific OEM repair data or inspection.
export const vehiclePartMetadata: Record<VehiclePartKey, VehiclePartMetadata> = {
  frontBumper: { label: "Ön tampon", zone: "ön", category: "cosmetic", structuralRisk: "low" },
  rearBumper: { label: "Arka tampon", zone: "arka", category: "cosmetic", structuralRisk: "low" },
  hood: { label: "Kaput", zone: "ön", category: "cosmetic", structuralRisk: "low" },
  trunkLid: { label: "Bagaj kapağı", zone: "arka", category: "cosmetic", structuralRisk: "low" },
  roof: { label: "Tavan", zone: "üst", category: "structural-adjacent", structuralRisk: "medium" },
  rightFrontFender: { label: "Sağ ön çamurluk", zone: "sağ ön", category: "cosmetic", structuralRisk: "low" },
  leftFrontFender: { label: "Sol ön çamurluk", zone: "sol ön", category: "cosmetic", structuralRisk: "low" },
  rightRearFender: { label: "Sağ arka çamurluk", zone: "sağ arka", category: "structural-adjacent", structuralRisk: "medium" },
  leftRearFender: { label: "Sol arka çamurluk", zone: "sol arka", category: "structural-adjacent", structuralRisk: "medium" },
  rightFrontDoor: { label: "Sağ ön kapı", zone: "sağ ön", category: "cosmetic", structuralRisk: "medium" },
  leftFrontDoor: { label: "Sol ön kapı", zone: "sol ön", category: "cosmetic", structuralRisk: "medium" },
  rightRearDoor: { label: "Sağ arka kapı", zone: "sağ arka", category: "cosmetic", structuralRisk: "medium" },
  leftRearDoor: { label: "Sol arka kapı", zone: "sol arka", category: "cosmetic", structuralRisk: "medium" },
  rightRockerPanel: { label: "Sağ marşpiyel", zone: "sağ alt yan", category: "structural", structuralRisk: "high" },
  leftRockerPanel: { label: "Sol marşpiyel", zone: "sol alt yan", category: "structural", structuralRisk: "high" },
  pillars: { label: "Direkler", zone: "yan gövde", category: "structural", structuralRisk: "high" },
  chassis: { label: "Şasi", zone: "alt gövde", category: "structural", structuralRisk: "high" }
};

export type DamageInput = { parts: Partial<Record<VehiclePartKey, PartCondition>>; heavyDamageRecord: boolean; tramerAmount: number | null };
export function analyzeDamage(input: DamageInput) {
  const parts = vehiclePartKeys.map((key) => {
    const condition = input.parts[key] ?? "unknown";
    return { key, ...vehiclePartMetadata[key], condition };
  });
  const counts = Object.fromEntries(partConditionValues.map((condition) => [condition, parts.filter((part) => part.condition === condition).length])) as Record<PartCondition, number>;
  const mlCounts = {
    replacedOrDamaged: counts.replaced + counts.damaged,
    paintedOrLocalPaint: counts.painted + counts.localPaint
  };
  const affectedStructural = parts.filter((part) => part.category !== "cosmetic" && part.condition !== "original");
  const replacedOrDamagedCount = counts.replaced + counts.damaged;
  const unknownCount = counts.unknown;
  const reasons = [
    ...(input.heavyDamageRecord ? ["heavy_damage_record"] : []),
    ...(affectedStructural.length ? ["structural_or_structural_adjacent_part_condition"] : []),
    ...(replacedOrDamagedCount ? ["replaced_or_damaged_part"] : []),
    ...(unknownCount ? ["part_condition_incomplete"] : []),
    ...(input.tramerAmount === null ? ["tramer_amount_unknown"] : [])
  ];
  return {
    parts,
    counts,
    mlCounts,
    tramerKnowledge: input.tramerAmount === null ? "unknown" as const : "known" as const,
    structuralReview: affectedStructural.length > 0,
    unknownCount,
    reasons
  };
}
