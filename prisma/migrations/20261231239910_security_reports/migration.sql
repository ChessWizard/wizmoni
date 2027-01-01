ALTER TABLE "SecurityScanProfile" ADD COLUMN "report" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "SecurityScanRun" ADD COLUMN "report" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "SecurityScanRun" ADD COLUMN "source" JSONB;
ALTER TABLE "SecurityScanRun" ADD COLUMN "reportError" TEXT;

CREATE INDEX "SecurityScanResult_projectId_check_at_idx" ON "SecurityScanResult"("projectId", "check", "at");

CREATE TABLE "SecurityScanReport" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "locale" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "mediaType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "bytes" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SecurityScanReport_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SecurityOwnCheck" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "about" TEXT NOT NULL DEFAULT '',
    "fix" TEXT NOT NULL DEFAULT '',
    "kind" TEXT NOT NULL,
    "area" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "owasp" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "resourceIds" JSONB NOT NULL DEFAULT '[]',
    "spec" JSONB NOT NULL,
    "secret" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SecurityOwnCheck_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SecurityScanReport_runId_format_locale_key" ON "SecurityScanReport"("runId", "format", "locale");
CREATE INDEX "SecurityOwnCheck_projectId_idx" ON "SecurityOwnCheck"("projectId");

ALTER TABLE "SecurityScanReport" ADD CONSTRAINT "SecurityScanReport_runId_fkey" FOREIGN KEY ("runId") REFERENCES "SecurityScanRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SecurityOwnCheck" ADD CONSTRAINT "SecurityOwnCheck_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
