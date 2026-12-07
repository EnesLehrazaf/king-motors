CREATE TABLE "CatalogChangeProposal" (
  "id" TEXT NOT NULL,
  "targetKind" TEXT NOT NULL,
  "targetId" TEXT NOT NULL,
  "baseRevision" TEXT NOT NULL,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "status" TEXT NOT NULL DEFAULT 'draft',
  "proposedChange" JSONB NOT NULL,
  "evidenceSource" TEXT NOT NULL,
  "evidenceReference" TEXT NOT NULL,
  "sourceUrl" TEXT,
  "createdById" TEXT NOT NULL,
  "reviewedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "reviewedAt" TIMESTAMP(3),
  CONSTRAINT "CatalogChangeProposal_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CatalogChangeProposal_status_createdAt_idx" ON "CatalogChangeProposal"("status", "createdAt");
CREATE INDEX "CatalogChangeProposal_targetKind_targetId_revision_idx" ON "CatalogChangeProposal"("targetKind", "targetId", "revision");
ALTER TABLE "CatalogChangeProposal" ADD CONSTRAINT "CatalogChangeProposal_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CatalogChangeProposal" ADD CONSTRAINT "CatalogChangeProposal_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CommercialPolicy" ADD COLUMN "draftRevision" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "CommercialPolicy" ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
