ALTER TABLE "CustomerApplication"
  ADD COLUMN "manualReviewRequired" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "manualReviewReason" TEXT;

CREATE INDEX "CustomerApplication_manualReviewRequired_status_idx"
  ON "CustomerApplication"("manualReviewRequired", "status");
