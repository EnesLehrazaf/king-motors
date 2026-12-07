CREATE FUNCTION reject_catalog_release_payload_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'Catalog release content and provenance are immutable';
END;
$$;

CREATE TRIGGER "CatalogRelease_immutable_payload"
BEFORE UPDATE OF "revision", "sha256", "package", "schemaVersion", "variantCount", "combinationCount", "createdById", "createdAt"
ON "CatalogRelease"
FOR EACH ROW
EXECUTE FUNCTION reject_catalog_release_payload_mutation();
