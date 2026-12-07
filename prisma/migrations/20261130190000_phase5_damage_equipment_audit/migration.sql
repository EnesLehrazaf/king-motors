-- Additive Phase 5 audit/fitment structures; existing records and values remain intact.
ALTER TABLE "Vehicle" ALTER COLUMN "tramerAmount" DROP NOT NULL;

ALTER TABLE "ValuationResult"
  ADD COLUMN "calculationTrace" JSONB,
  ADD COLUMN "requestFingerprint" TEXT,
  ADD COLUMN "modelArtifactSha256" TEXT,
  ADD COLUMN "policyVersion" TEXT,
  ADD COLUMN "manualReviewRequired" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "commercialOfferEligible" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "reviewedAt" TIMESTAMP(3),
  ADD COLUMN "reviewedById" TEXT,
  ADD COLUMN "reviewEvidence" TEXT;

CREATE INDEX "ValuationResult_manualReviewRequired_commercialOfferEligible_idx"
  ON "ValuationResult"("manualReviewRequired", "commercialOfferEligible");

CREATE TYPE "EquipmentFitmentKind" AS ENUM ('standard', 'optional', 'unavailable');

CREATE TABLE "VehicleEquipmentFitment" (
  "combinationId" TEXT NOT NULL,
  "equipmentKey" TEXT NOT NULL,
  "kind" "EquipmentFitmentKind" NOT NULL,
  "evidenceReference" TEXT NOT NULL,
  "verifiedById" TEXT NOT NULL,
  "verifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "VehicleEquipmentFitment_pkey" PRIMARY KEY ("combinationId", "equipmentKey")
);

CREATE INDEX "VehicleEquipmentFitment_equipmentKey_kind_idx"
  ON "VehicleEquipmentFitment"("equipmentKey", "kind");

ALTER TABLE "VehicleEquipmentFitment"
  ADD CONSTRAINT "VehicleEquipmentFitment_combinationId_fkey"
  FOREIGN KEY ("combinationId") REFERENCES "VehicleCatalogCombination"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ValuationResult"
  ADD CONSTRAINT "ValuationResult_reviewedById_fkey"
  FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
