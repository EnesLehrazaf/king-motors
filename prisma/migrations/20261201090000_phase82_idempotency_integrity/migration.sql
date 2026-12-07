ALTER TABLE "CustomerApplication"
  ADD COLUMN "idempotencyScope" TEXT,
  ADD COLUMN "idempotencyKey" TEXT,
  ADD COLUMN "idempotencyPayloadHash" TEXT,
  ADD COLUMN "idempotencyExpiresAt" TIMESTAMP(3);

CREATE UNIQUE INDEX "CustomerApplication_idempotencyScope_idempotencyKey_key"
  ON "CustomerApplication"("idempotencyScope", "idempotencyKey");

ALTER TABLE "ValuationResult" ADD COLUMN "responseSnapshot" JSONB;

CREATE UNIQUE INDEX "CommercialPolicy_one_active_per_segment"
  ON "CommercialPolicy"("segmentKey") WHERE "status" = 'active';
