CREATE TABLE "CatalogRelease" (
    "revision" TEXT NOT NULL,
    "sha256" VARCHAR(64) NOT NULL,
    "package" JSONB NOT NULL,
    "schemaVersion" INTEGER NOT NULL,
    "variantCount" INTEGER NOT NULL,
    "combinationCount" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'candidate',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "activatedAt" TIMESTAMP(3),
    "activatedById" TEXT,
    CONSTRAINT "CatalogRelease_pkey" PRIMARY KEY ("revision"),
    CONSTRAINT "CatalogRelease_sha256_check" CHECK ("sha256" ~ '^[a-f0-9]{64}$'),
    CONSTRAINT "CatalogRelease_status_check" CHECK ("status" IN ('candidate', 'active', 'retired')),
    CONSTRAINT "CatalogRelease_counts_check" CHECK ("variantCount" > 0 AND "combinationCount" > 0)
);

CREATE INDEX "CatalogRelease_status_createdAt_idx" ON "CatalogRelease"("status", "createdAt");

CREATE TABLE "CatalogActivePointer" (
    "id" TEXT NOT NULL,
    "revision" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CatalogActivePointer_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CatalogActivePointer_revision_key" UNIQUE ("revision"),
    CONSTRAINT "CatalogActivePointer_active_id_check" CHECK ("id" = 'active')
);

CREATE INDEX "CatalogActivePointer_revision_idx" ON "CatalogActivePointer"("revision");

ALTER TABLE "CatalogActivePointer" ADD CONSTRAINT "CatalogActivePointer_revision_fkey"
FOREIGN KEY ("revision") REFERENCES "CatalogRelease"("revision") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Vehicle" ADD COLUMN "catalogRevision" TEXT;
ALTER TABLE "ValuationResult" ADD COLUMN "catalogRevision" TEXT;

CREATE INDEX "Vehicle_catalogRevision_idx" ON "Vehicle"("catalogRevision");
CREATE INDEX "ValuationResult_catalogRevision_idx" ON "ValuationResult"("catalogRevision");
