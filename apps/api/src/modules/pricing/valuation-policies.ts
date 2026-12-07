/**
 * Versioned policy registry. The legacy heavy-damage factor is retained unchanged
 * because it is already part of current outputs; the policy is not calibration-backed
 * and therefore cannot authorize an automated commercial offer.
 */
export const damagePolicy = {
  id: "legacy-heavy-damage-factor",
  version: "1.0.0-legacy",
  calibrationStatus: "uncalibrated" as "uncalibrated" | "calibrated",
  legacyHeavyDamageMultiplier: 0.82,
  calibrationRows: 0,
  commercialOfferAllowed: false
};

export const equipmentPolicy = {
  id: "optional-equipment-market-adjustment",
  version: "1.0.0-draft",
  calibrationStatus: "uncalibrated" as "uncalibrated" | "calibrated",
  commercialOfferAllowed: false,
  appliesAdjustment: false as const
};

export function applyLegacyDamagePolicy(value: number, heavyDamageRecord: boolean) {
  const multiplier = heavyDamageRecord ? damagePolicy.legacyHeavyDamageMultiplier : 1;
  return { before: value, after: value * multiplier, multiplier };
}
