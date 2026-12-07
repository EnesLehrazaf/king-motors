CREATE TABLE "CatalogPackageProposal" (
    "id" TEXT NOT NULL,
    "baseRevision" TEXT NOT NULL,
    "catalogRevision" TEXT NOT NULL,
    "sourceSha256" VARCHAR(64) NOT NULL,
    "packageSha256" VARCHAR(64) NOT NULL,
    "package" JSONB NOT NULL,
    "variantCount" INTEGER NOT NULL,
    "combinationCount" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending_review',
    "createdById" TEXT NOT NULL,
    "reviewedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedAt" TIMESTAMP(3),
    CONSTRAINT "CatalogPackageProposal_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CatalogPackageProposal_sourceSha256_check" CHECK ("sourceSha256" ~ '^[a-f0-9]{64}$'),
    CONSTRAINT "CatalogPackageProposal_packageSha256_check" CHECK ("packageSha256" ~ '^[a-f0-9]{64}$'),
    CONSTRAINT "CatalogPackageProposal_counts_check" CHECK ("variantCount" > 0 AND "combinationCount" > 0),
    CONSTRAINT "CatalogPackageProposal_status_check" CHECK ("status" IN ('pending_review', 'approved_pending_sync', 'rejected', 'published')),
    CONSTRAINT "CatalogPackageProposal_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "CatalogPackageProposal_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "CatalogPackageProposal_baseRevision_status_createdAt_idx"
    ON "CatalogPackageProposal"("baseRevision", "status", "createdAt");

ALTER TABLE "CatalogRelease" ADD COLUMN "packageProposalId" TEXT;
CREATE UNIQUE INDEX "CatalogRelease_packageProposalId_key" ON "CatalogRelease"("packageProposalId");
ALTER TABLE "CatalogRelease" ADD CONSTRAINT "CatalogRelease_packageProposalId_fkey"
    FOREIGN KEY ("packageProposalId") REFERENCES "CatalogPackageProposal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION reject_catalog_package_proposal_payload_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF ROW(NEW."baseRevision", NEW."catalogRevision", NEW."sourceSha256", NEW."packageSha256", NEW."package", NEW."variantCount", NEW."combinationCount", NEW."createdById", NEW."createdAt")
       IS DISTINCT FROM
       ROW(OLD."baseRevision", OLD."catalogRevision", OLD."sourceSha256", OLD."packageSha256", OLD."package", OLD."variantCount", OLD."combinationCount", OLD."createdById", OLD."createdAt") THEN
        RAISE EXCEPTION 'Catalog package proposal content and provenance are immutable';
    END IF;
    IF OLD."reviewedById" IS NOT NULL AND ROW(NEW."reviewedById", NEW."reviewedAt") IS DISTINCT FROM ROW(OLD."reviewedById", OLD."reviewedAt") THEN
        RAISE EXCEPTION 'Catalog package proposal reviewer provenance is immutable';
    END IF;
    RETURN NEW;
END;
$$;

CREATE FUNCTION reject_catalog_package_proposal_delete()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'Catalog package proposals are immutable audit records';
END;
$$;

CREATE TRIGGER "CatalogPackageProposal_immutable_payload"
BEFORE UPDATE ON "CatalogPackageProposal"
FOR EACH ROW
EXECUTE FUNCTION reject_catalog_package_proposal_payload_mutation();

CREATE TRIGGER "CatalogPackageProposal_immutable_record"
BEFORE DELETE ON "CatalogPackageProposal"
FOR EACH ROW
EXECUTE FUNCTION reject_catalog_package_proposal_delete();

CREATE TRIGGER "CatalogRelease_immutable_package_proposal"
BEFORE UPDATE OF "packageProposalId"
ON "CatalogRelease"
FOR EACH ROW
EXECUTE FUNCTION reject_catalog_release_payload_mutation();
