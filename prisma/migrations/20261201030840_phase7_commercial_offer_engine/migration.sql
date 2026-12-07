-- CreateEnum
CREATE TYPE "CommercialPolicyStatus" AS ENUM ('draft', 'approved', 'active', 'archived');

-- CreateEnum
CREATE TYPE "CommercialCalibrationStatus" AS ENUM ('unverified', 'verified', 'rejected');

-- CreateTable
CREATE TABLE "CommercialPolicy" (
    "id" TEXT NOT NULL,
    "policyKey" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "segmentKey" TEXT NOT NULL,
    "status" "CommercialPolicyStatus" NOT NULL DEFAULT 'draft',
    "calibrationStatus" "CommercialCalibrationStatus" NOT NULL DEFAULT 'unverified',
    "currency" TEXT NOT NULL DEFAULT 'TRY',
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "effectiveTo" TIMESTAMP(3),
    "parameters" JSONB NOT NULL,
    "calibrationEvidence" JSONB,
    "createdById" TEXT NOT NULL,
    "approvedById" TEXT,
    "activatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approvedAt" TIMESTAMP(3),
    "activatedAt" TIMESTAMP(3),

    CONSTRAINT "CommercialPolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CommercialPolicyEvent" (
    "id" TEXT NOT NULL,
    "policyId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "reason" TEXT,
    "beforeJson" JSONB,
    "afterJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CommercialPolicyEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CommercialCalculation" (
    "id" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "policyId" TEXT,
    "policyVersion" INTEGER,
    "marketSnapshotId" TEXT,
    "marketDatasetVersion" TEXT,
    "modelArtifactSha256" TEXT,
    "calculationStatus" TEXT NOT NULL,
    "commercialOfferEligible" BOOLEAN NOT NULL DEFAULT false,
    "inputJson" JSONB NOT NULL,
    "traceJson" JSONB NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CommercialCalculation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CommercialPolicy_status_effectiveFrom_effectiveTo_idx" ON "CommercialPolicy"("status", "effectiveFrom", "effectiveTo");

-- CreateIndex
CREATE INDEX "CommercialPolicy_segmentKey_status_idx" ON "CommercialPolicy"("segmentKey", "status");

-- CreateIndex
CREATE UNIQUE INDEX "CommercialPolicy_policyKey_version_key" ON "CommercialPolicy"("policyKey", "version");

-- CreateIndex
CREATE INDEX "CommercialPolicyEvent_policyId_createdAt_idx" ON "CommercialPolicyEvent"("policyId", "createdAt");

-- CreateIndex
CREATE INDEX "CommercialPolicyEvent_actorId_createdAt_idx" ON "CommercialPolicyEvent"("actorId", "createdAt");

-- CreateIndex
CREATE INDEX "CommercialCalculation_fingerprint_idx" ON "CommercialCalculation"("fingerprint");

-- CreateIndex
CREATE INDEX "CommercialCalculation_policyId_policyVersion_createdAt_idx" ON "CommercialCalculation"("policyId", "policyVersion", "createdAt");

-- CreateIndex
CREATE INDEX "CommercialCalculation_commercialOfferEligible_createdAt_idx" ON "CommercialCalculation"("commercialOfferEligible", "createdAt");

-- AddForeignKey
ALTER TABLE "CommercialPolicy" ADD CONSTRAINT "CommercialPolicy_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommercialPolicy" ADD CONSTRAINT "CommercialPolicy_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommercialPolicy" ADD CONSTRAINT "CommercialPolicy_activatedById_fkey" FOREIGN KEY ("activatedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommercialPolicyEvent" ADD CONSTRAINT "CommercialPolicyEvent_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "CommercialPolicy"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommercialPolicyEvent" ADD CONSTRAINT "CommercialPolicyEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommercialCalculation" ADD CONSTRAINT "CommercialCalculation_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "CommercialPolicy"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommercialCalculation" ADD CONSTRAINT "CommercialCalculation_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- RenameIndex
ALTER INDEX "ValuationResult_manualReviewRequired_commercialOfferEligible_id" RENAME TO "ValuationResult_manualReviewRequired_commercialOfferEligibl_idx";
