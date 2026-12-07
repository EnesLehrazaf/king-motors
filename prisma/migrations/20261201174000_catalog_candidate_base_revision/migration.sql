ALTER TABLE "CatalogRelease" ADD COLUMN "baseRevision" TEXT;

CREATE TRIGGER "CatalogRelease_immutable_base_revision"
BEFORE UPDATE OF "baseRevision"
ON "CatalogRelease"
FOR EACH ROW
EXECUTE FUNCTION reject_catalog_release_payload_mutation();
