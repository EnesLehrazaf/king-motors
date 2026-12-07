export const vehiclePartKeys = [
  "frontBumper", "rearBumper", "hood", "trunkLid", "roof", "rightFrontFender", "leftFrontFender",
  "rightRearFender", "leftRearFender", "rightFrontDoor", "leftFrontDoor", "rightRearDoor", "leftRearDoor",
  "rightRockerPanel", "leftRockerPanel", "pillars", "chassis"
] as const;

export const partConditionValues = ["original", "localPaint", "painted", "replaced", "damaged", "unknown"] as const;
export type VehiclePartKey = (typeof vehiclePartKeys)[number];
export type PartCondition = (typeof partConditionValues)[number];
