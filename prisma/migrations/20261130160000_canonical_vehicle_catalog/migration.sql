CREATE TABLE "VehicleCatalogVariant" (
    "id" TEXT NOT NULL,
    "catalogRevision" TEXT NOT NULL,
    "brand" TEXT NOT NULL,
    "series" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "yearFrom" INTEGER NOT NULL,
    "yearTo" INTEGER,
    "bodyType" TEXT NOT NULL,
    "fuelType" TEXT NOT NULL,
    "transmission" TEXT NOT NULL,
    "engineSize" TEXT NOT NULL,
    "enginePower" TEXT NOT NULL,
    "drivetrain" TEXT NOT NULL,
    "equipmentPackage" TEXT NOT NULL,
    CONSTRAINT "VehicleCatalogVariant_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "VehicleCatalogCombination" (
    "id" TEXT NOT NULL,
    "catalogRevision" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,
    "modelYear" INTEGER NOT NULL,
    "supportSnapshotId" TEXT NOT NULL,
    "supportStatus" TEXT NOT NULL,
    "modelFeatureMappingStatus" TEXT NOT NULL,
    "datasetRows" INTEGER,
    "trainingRows" INTEGER,
    CONSTRAINT "VehicleCatalogCombination_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "VehicleCatalogCombination_variantId_modelYear_key"
    ON "VehicleCatalogCombination"("variantId", "modelYear");
CREATE INDEX "VehicleCatalogVariant_brand_series_idx"
    ON "VehicleCatalogVariant"("brand", "series");
CREATE INDEX "VehicleCatalogCombination_modelYear_idx"
    ON "VehicleCatalogCombination"("modelYear");
CREATE INDEX "VehicleCatalogCombination_catalogRevision_variantId_modelYear_idx"
    ON "VehicleCatalogCombination"("catalogRevision", "variantId", "modelYear");

ALTER TABLE "Vehicle" ADD COLUMN "catalogCombinationId" TEXT;
CREATE INDEX "Vehicle_catalogCombinationId_idx" ON "Vehicle"("catalogCombinationId");

ALTER TABLE "VehicleCatalogCombination"
    ADD CONSTRAINT "VehicleCatalogCombination_variantId_fkey"
    FOREIGN KEY ("variantId") REFERENCES "VehicleCatalogVariant"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Vehicle"
    ADD CONSTRAINT "Vehicle_catalogCombinationId_fkey"
    FOREIGN KEY ("catalogCombinationId") REFERENCES "VehicleCatalogCombination"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
