import { z } from "zod";
import { partConditionValues, vehiclePartKeys } from "./vehicle-parts.js";

export const applicationStatuses = [
  "new",
  "toCall",
  "called",
  "unreachable",
  "callAgain",
  "appointmentScheduled",
  "inspectionPending",
  "inspectionCompleted",
  "offerMade",
  "customerThinking",
  "purchased",
  "negative",
  "cancelled"
] as const;

export const roleValues = ["OWNER", "MANAGER", "SALES_REP", "EXPERT", "VIEWER"] as const;

export const equipmentValues = [
  "sunroof",
  "panoramicRoof",
  "leatherSeats",
  "heatedSeats",
  "cooledSeats",
  "electricSeats",
  "digitalCluster",
  "rearCamera",
  "camera360",
  "parkingSensor",
  "adaptiveCruise",
  "laneAssist",
  "blindSpot",
  "premiumAudio",
  "keyless",
  "electricTailgate",
  "optionalWheels",
  "safetyPackages"
] as const;

export const partConditionSchema = z.enum(partConditionValues);
export const applicationStatusSchema = z.enum(applicationStatuses);
export const roleSchema = z.enum(roleValues);
export const equipmentSchema = z.enum(equipmentValues);

export const customerSchema = z.object({
  firstName: z.string().min(2, "Ad en az 2 karakter olmalıdır."),
  lastName: z.string().min(2, "Soyad en az 2 karakter olmalıdır."),
  phone: z.string().refine((value) => value.replace(/\D/g, "").length >= 10, "Telefon numarası eksik görünüyor."),
  city: z.string().min(2, "Şehir seçilmelidir.")
});

export const vehicleSchema = z.object({
  catalogRevision: z.string().regex(/^v[0-9]+-[a-f0-9]{16}$/, "Güncel katalog sürümü gereklidir."),
  catalogCombinationId: z.string().regex(/^veh_[a-f0-9]{24}$/, "Katalog kombinasyonu seçilmelidir."),
  brand: z.string().min(1, "Marka seçilmelidir."),
  model: z.string().min(1, "Model seçilmelidir."),
  modelYear: z.coerce.number().int().min(1991).max(new Date().getFullYear() + 1),
  bodyType: z.string().min(1),
  fuelType: z.string().min(1),
  transmission: z.string().min(1),
  engineSize: z.string().min(1),
  enginePower: z.string().min(1),
  drivetrain: z.string().min(1),
  trimPackage: z.string().min(1),
  mileage: z.coerce.number().int().min(0).max(1500000),
  color: z.string().min(1),
  city: z.string().min(1)
});

export const damageSchema = z.object({
  tramerStatus: z.enum(["present", "none", "unknown"]).optional(),
  tramerAmount: z.preprocess((value) => {
    if (value === null || value === "") return null;
    if (typeof value === "string") {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : value;
    }
    return value;
  }, z.number().min(0).nullable()).default(null),
  heavyDamageRecord: z.boolean(),
  accidentHistory: z.string().optional(),
  mechanicalIssues: z.string().optional(),
  brokenEquipment: z.string().optional(),
  authorizedServiceHistory: z.boolean(),
  maintenanceHistory: z.string().optional(),
  inspectionValidUntil: z.string().optional(),
  tireCondition: z.string().optional(),
  spareKey: z.boolean(),
  commercialUseHistory: z.boolean(),
  smoking: z.boolean()
}).superRefine((damage, context) => {
  if (!damage.tramerStatus) {
    context.addIssue({ code: "custom", path: ["tramerStatus"], message: "Tramer durumu seçilmelidir." });
    return;
  }
  if (damage.tramerStatus === "present" && (damage.tramerAmount === null || damage.tramerAmount <= 0)) {
    context.addIssue({ code: "custom", path: ["tramerAmount"], message: "Tramer varsa sıfırdan büyük tutar girilmelidir." });
  }
  if (damage.tramerStatus === "none" && damage.tramerAmount !== 0) {
    context.addIssue({ code: "custom", path: ["tramerAmount"], message: "Tramer yok seçeneğinde tutar sıfır olmalıdır." });
  }
  if (damage.tramerStatus === "unknown" && damage.tramerAmount !== null) {
    context.addIssue({ code: "custom", path: ["tramerAmount"], message: "Bilinmeyen tramer tutarı boş kalmalıdır." });
  }
});

export const valuationDraftSchema = z.object({
  customer: customerSchema,
  vehicle: vehicleSchema,
  damage: damageSchema,
  equipment: z.array(equipmentSchema),
  parts: z.record(z.enum(vehiclePartKeys), partConditionSchema),
  consents: z.object({
    kvkkNotice: z.boolean(),
    offerContact: z.boolean(),
    marketing: z.boolean().default(false)
  })
});

export const directValuationSchema = z.object({
  customer: z
    .object({
      firstName: z.string().optional().default(""),
      lastName: z.string().optional().default(""),
      phone: z.string().optional().default(""),
      city: z.string().optional().default("İstanbul")
    })
    .optional(),
  vehicle: vehicleSchema,
  damage: damageSchema,
  equipment: z.array(equipmentSchema).default([]),
  parts: z.record(z.enum(vehiclePartKeys), partConditionSchema),
  consents: z
    .object({
      kvkkNotice: z.boolean().optional().default(false),
      offerContact: z.boolean().optional().default(false),
      marketing: z.boolean().optional().default(false)
    })
    .optional()
});

export const valuationResultSchema = z.object({
  marketLow: z.number(),
  marketHigh: z.number(),
  offerLow: z.number(),
  offerHigh: z.number(),
  quickSale: z.number(),
  confidence: z.enum(["unavailable", "low", "medium", "high"]),
  commercialOfferEligible: z.boolean(),
  manualReviewRequired: z.boolean(),
  manualReviewReasons: z.array(z.string()),
  commercialRisk: z.enum(["manual-review-required", "not-assessed"]),
  audit: z.object({
    traceVersion: z.string(),
    requestFingerprint: z.string().length(64),
    modelArtifactSha256: z.string().length(64),
    catalogSupportSnapshotId: z.string(),
    catalogRevision: z.string().regex(/^v[0-9]+-[a-f0-9]{16}$/),
    rawMl: z.object({ prediction: z.number(), rangeLow: z.number(), rangeHigh: z.number() }),
    mlEvaluatedFactors: z.array(z.string()),
    damage: z.object({
      partCounts: z.record(z.string(), z.number().int().nonnegative()),
      parts: z.array(z.object({ key: z.string(), condition: partConditionSchema, category: z.string(), structuralRisk: z.string() })),
      tramerKnowledge: z.enum(["known", "unknown"]),
      heavyDamageRecord: z.boolean()
    }),
    equipment: z.object({
      selections: z.array(z.object({ key: equipmentSchema, fitment: z.enum(["standard", "optional", "unavailable", "unverified"]) })),
      adjustmentApplied: z.literal(0)
    }),
    policies: z.object({
      damage: z.object({
        id: z.string(), version: z.string(), calibrationStatus: z.enum(["uncalibrated", "calibrated"]), multiplierApplied: z.number(),
        appliedTo: z.array(z.enum(["prediction", "rangeLow", "rangeHigh"]))
      }),
      equipment: z.object({ id: z.string(), version: z.string(), calibrationStatus: z.enum(["uncalibrated", "calibrated"]), adjustmentApplied: z.literal(0) })
    }),
    appliedAdjustments: z.array(z.object({ id: z.string(), factor: z.number(), before: z.number(), after: z.number(), basis: z.string() })),
    dataGaps: z.array(z.string()),
    finalEstimate: z.object({ marketLow: z.number(), marketHigh: z.number() }),
    displayBand: z.object({
      policy: z.enum(["supported-centered-10-percent", "limited-centered-15-percent", "sparse-centered-20-percent", "existing-adjusted-ml-range"]),
      lowerFactor: z.number().nullable(),
      upperFactor: z.number().nullable(),
      verifiedConfidenceInterval: z.literal(false)
    }),
    commercialDerivation: z.object({
      offerLowFactor: z.number(),
      offerHighFactor: z.number(),
      quickSaleBaseFactor: z.number(),
      offerLow: z.number(),
      offerHigh: z.number(),
      quickSale: z.number(),
      eligible: z.boolean()
    }),
    modelSupportStatus: z.enum(["supported", "limited", "sparse", "unavailable", "ambiguous"]),
    statisticalConfidence: z.literal("unavailable")
  }),
  modelSupport: z.object({
    status: z.enum(["supported", "limited", "sparse", "unavailable", "ambiguous"]),
    datasetRows: z.number().int().nonnegative().nullable(),
    trainingRows: z.number().int().nonnegative().nullable(),
    warning: z.string().nullable(),
    snapshotId: z.string().min(1)
  }),
  updatedAt: z.string()
});

export type { PartCondition, VehiclePartKey } from "./vehicle-parts.js";
export type ApplicationStatus = z.infer<typeof applicationStatusSchema>;
export type UserRole = z.infer<typeof roleSchema>;
export type Equipment = z.infer<typeof equipmentSchema>;
export type EquipmentFitment = "standard" | "optional" | "unavailable" | "unverified";
export type ValuationDraft = z.infer<typeof valuationDraftSchema>;
export type DirectValuationInput = z.infer<typeof directValuationSchema>;
export type ValuationResult = z.infer<typeof valuationResultSchema>;

export * from "./vehicle-catalog.js";
export * from "./vehicle-parts.js";
export * from "./damage-analysis.js";
