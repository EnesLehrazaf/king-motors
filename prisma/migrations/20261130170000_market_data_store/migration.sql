-- CreateEnum
CREATE TYPE "MarketDataSourceType" AS ENUM ('CSV', 'JSON', 'AUTHORIZED_API', 'INTERNAL_SALES', 'MANUAL');

-- CreateEnum
CREATE TYPE "MarketListingState" AS ENUM ('active', 'inactive', 'sold', 'unknown');

-- CreateEnum
CREATE TYPE "MarketValidationState" AS ENUM ('pending', 'source_verified', 'rejected');

-- CreateEnum
CREATE TYPE "MarketImportState" AS ENUM ('running', 'succeeded', 'partial', 'failed');

-- CreateTable
CREATE TABLE "MarketDataSource" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "kind" "MarketDataSourceType" NOT NULL,
    "termsReference" TEXT,
    "accessApproved" BOOLEAN NOT NULL DEFAULT false,
    "reliabilityScore" DOUBLE PRECISION,
    "reliabilityEvidence" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketDataSource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketListing" (
    "id" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "sourceListingId" TEXT NOT NULL,
    "canonicalCombinationId" TEXT NOT NULL,
    "listingDate" TIMESTAMP(3),
    "collectedAt" TIMESTAMP(3) NOT NULL,
    "lastUpdatedAt" TIMESTAMP(3),
    "lastSeenAt" TIMESTAMP(3) NOT NULL,
    "listingState" "MarketListingState" NOT NULL DEFAULT 'unknown',
    "currency" TEXT NOT NULL,
    "askingPrice" DECIMAL(14,2) NOT NULL,
    "realizedSalePrice" DECIMAL(14,2),
    "mileage" INTEGER NOT NULL,
    "city" TEXT,
    "tramerAmount" DECIMAL(14,2),
    "heavyDamageRecord" BOOLEAN,
    "damageParts" JSONB NOT NULL,
    "equipment" JSONB NOT NULL,
    "validationState" "MarketValidationState" NOT NULL DEFAULT 'pending',
    "validationEvidence" TEXT,
    "verifiedById" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "reliabilitySnapshot" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketListing_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketPriceObservation" (
    "id" TEXT NOT NULL,
    "listingId" TEXT NOT NULL,
    "observedAt" TIMESTAMP(3) NOT NULL,
    "askingPrice" DECIMAL(14,2) NOT NULL,
    "realizedSalePrice" DECIMAL(14,2),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MarketPriceObservation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketImportRun" (
    "id" TEXT NOT NULL,
    "providerKey" TEXT NOT NULL,
    "sourceId" TEXT,
    "inputSha256" TEXT,
    "status" "MarketImportState" NOT NULL DEFAULT 'running',
    "receivedCount" INTEGER NOT NULL DEFAULT 0,
    "acceptedCount" INTEGER NOT NULL DEFAULT 0,
    "rejectedCount" INTEGER NOT NULL DEFAULT 0,
    "report" JSONB,
    "errorMessage" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "MarketImportRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MarketDataSource_key_key" ON "MarketDataSource"("key");

-- CreateIndex
CREATE INDEX "MarketDataSource_kind_accessApproved_idx" ON "MarketDataSource"("kind", "accessApproved");

-- CreateIndex
CREATE INDEX "MarketListing_canonicalCombinationId_listingState_validatio_idx" ON "MarketListing"("canonicalCombinationId", "listingState", "validationState", "lastSeenAt");

-- CreateIndex
CREATE INDEX "MarketListing_sourceId_collectedAt_idx" ON "MarketListing"("sourceId", "collectedAt");

-- CreateIndex
CREATE UNIQUE INDEX "MarketListing_sourceId_sourceListingId_key" ON "MarketListing"("sourceId", "sourceListingId");

-- CreateIndex
CREATE INDEX "MarketPriceObservation_observedAt_idx" ON "MarketPriceObservation"("observedAt");

-- CreateIndex
CREATE UNIQUE INDEX "MarketPriceObservation_listingId_observedAt_key" ON "MarketPriceObservation"("listingId", "observedAt");

-- CreateIndex
CREATE INDEX "MarketImportRun_providerKey_startedAt_idx" ON "MarketImportRun"("providerKey", "startedAt");

-- CreateIndex
CREATE INDEX "MarketImportRun_status_startedAt_idx" ON "MarketImportRun"("status", "startedAt");

-- AddForeignKey
ALTER TABLE "MarketListing" ADD CONSTRAINT "MarketListing_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "MarketDataSource"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketListing" ADD CONSTRAINT "MarketListing_canonicalCombinationId_fkey" FOREIGN KEY ("canonicalCombinationId") REFERENCES "VehicleCatalogCombination"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketPriceObservation" ADD CONSTRAINT "MarketPriceObservation_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "MarketListing"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketImportRun" ADD CONSTRAINT "MarketImportRun_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "MarketDataSource"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- RenameIndex
ALTER INDEX "VehicleCatalogCombination_catalogRevision_variantId_modelYear_i" RENAME TO "VehicleCatalogCombination_catalogRevision_variantId_modelYe_idx";
