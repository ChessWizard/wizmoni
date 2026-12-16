ALTER TYPE "FindingStatus" ADD VALUE 'ARCHIVED';

ALTER TABLE "Finding" ADD COLUMN "resolvedBy" TEXT,
ADD COLUMN "resolveNote" TEXT,
ADD COLUMN "archivedAt" TIMESTAMP(3),
ADD COLUMN "archivedBy" TEXT,
ADD COLUMN "archivedUntil" TIMESTAMP(3),
ADD COLUMN "archivedSeverity" "Severity",
ADD COLUMN "confirmedAt" TIMESTAMP(3),
ADD COLUMN "confirmation" JSONB;

ALTER TABLE "Incident" ADD COLUMN "archivedAt" TIMESTAMP(3),
ADD COLUMN "archivedById" TEXT,
ADD COLUMN "archivedUntil" TIMESTAMP(3),
ADD COLUMN "archivedSeverity" "Severity";

CREATE INDEX "Finding_status_archivedUntil_idx" ON "Finding"("status", "archivedUntil");

CREATE INDEX "Incident_projectId_archivedAt_idx" ON "Incident"("projectId", "archivedAt");
