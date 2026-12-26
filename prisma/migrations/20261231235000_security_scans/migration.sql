CREATE TABLE "SecurityScanProfile" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "builtIn" BOOLEAN NOT NULL DEFAULT false,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "cron" TEXT NOT NULL,
    "timeZone" TEXT NOT NULL DEFAULT 'UTC',
    "scope" JSONB NOT NULL,
    "notify" JSONB NOT NULL,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "lastRunAt" TIMESTAMP(3),

    CONSTRAINT "SecurityScanProfile_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SecurityScanRun" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "profileId" TEXT,
    "name" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "scope" JSONB NOT NULL,
    "marker" TEXT NOT NULL,
    "userId" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "resources" INTEGER NOT NULL DEFAULT 0,
    "scanned" INTEGER NOT NULL DEFAULT 0,
    "passed" INTEGER NOT NULL DEFAULT 0,
    "failed" INTEGER NOT NULL DEFAULT 0,
    "skipped" INTEGER NOT NULL DEFAULT 0,
    "errors" INTEGER NOT NULL DEFAULT 0,
    "crit" INTEGER NOT NULL DEFAULT 0,
    "warn" INTEGER NOT NULL DEFAULT 0,
    "info" INTEGER NOT NULL DEFAULT 0,
    "opened" INTEGER NOT NULL DEFAULT 0,
    "resolved" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,

    CONSTRAINT "SecurityScanRun_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SecurityScanResult" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "resourceId" TEXT,
    "resourceName" TEXT NOT NULL,
    "resourceKind" TEXT NOT NULL,
    "check" TEXT NOT NULL,
    "area" TEXT NOT NULL,
    "subject" TEXT NOT NULL DEFAULT '',
    "state" TEXT NOT NULL,
    "severity" TEXT,
    "params" JSONB NOT NULL,
    "evidence" JSONB NOT NULL,
    "reason" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SecurityScanResult_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SecurityAttack" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "resourceId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "stage" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "requests" INTEGER NOT NULL DEFAULT 0,
    "peakPerMinute" INTEGER NOT NULL DEFAULT 0,
    "addresses" INTEGER NOT NULL DEFAULT 0,
    "sources" JSONB NOT NULL,
    "routes" JSONB NOT NULL,
    "answers" JSONB NOT NULL,
    "detail" JSONB NOT NULL,
    "partial" BOOLEAN NOT NULL DEFAULT false,
    "readUntil" TIMESTAMP(3) NOT NULL,
    "closedBy" TEXT,
    "closedAt" TIMESTAMP(3),
    "note" TEXT,

    CONSTRAINT "SecurityAttack_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SecurityBlock" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "target" JSONB NOT NULL,
    "status" TEXT NOT NULL,
    "reason" TEXT NOT NULL DEFAULT '',
    "attackId" TEXT,
    "origin" TEXT NOT NULL,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),
    "removedAt" TIMESTAMP(3),
    "removedBy" TEXT,
    "error" TEXT,

    CONSTRAINT "SecurityBlock_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SecurityScanProfile_projectId_idx" ON "SecurityScanProfile"("projectId");
CREATE INDEX "SecurityScanRun_projectId_startedAt_idx" ON "SecurityScanRun"("projectId", "startedAt");
CREATE INDEX "SecurityScanRun_profileId_startedAt_idx" ON "SecurityScanRun"("profileId", "startedAt");
CREATE INDEX "SecurityScanResult_runId_idx" ON "SecurityScanResult"("runId");
CREATE INDEX "SecurityScanResult_projectId_resourceId_at_idx" ON "SecurityScanResult"("projectId", "resourceId", "at");
CREATE INDEX "SecurityAttack_projectId_status_lastSeenAt_idx" ON "SecurityAttack"("projectId", "status", "lastSeenAt");
CREATE INDEX "SecurityAttack_resourceId_type_status_idx" ON "SecurityAttack"("resourceId", "type", "status");
CREATE INDEX "SecurityBlock_projectId_status_idx" ON "SecurityBlock"("projectId", "status");

ALTER TABLE "SecurityScanProfile" ADD CONSTRAINT "SecurityScanProfile_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SecurityScanRun" ADD CONSTRAINT "SecurityScanRun_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SecurityScanRun" ADD CONSTRAINT "SecurityScanRun_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "SecurityScanProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SecurityScanResult" ADD CONSTRAINT "SecurityScanResult_runId_fkey" FOREIGN KEY ("runId") REFERENCES "SecurityScanRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SecurityAttack" ADD CONSTRAINT "SecurityAttack_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SecurityAttack" ADD CONSTRAINT "SecurityAttack_resourceId_fkey" FOREIGN KEY ("resourceId") REFERENCES "Resource"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SecurityBlock" ADD CONSTRAINT "SecurityBlock_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SecurityBlock" ADD CONSTRAINT "SecurityBlock_attackId_fkey" FOREIGN KEY ("attackId") REFERENCES "SecurityAttack"("id") ON DELETE SET NULL ON UPDATE CASCADE;
