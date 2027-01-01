CREATE TABLE "CloudRepair" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "cloud" TEXT NOT NULL,
    "account" TEXT NOT NULL,
    "region" TEXT NOT NULL DEFAULT '',
    "credentialId" TEXT,
    "issue" TEXT NOT NULL,
    "rule" TEXT NOT NULL,
    "repair" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "detail" JSONB NOT NULL DEFAULT '{}',
    "note" TEXT NOT NULL DEFAULT '',
    "by" TEXT NOT NULL DEFAULT '',
    "until" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "undoneAt" TIMESTAMP(3),
    "undoneBy" TEXT,

    CONSTRAINT "CloudRepair_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "CloudRepair_projectId_createdAt_idx" ON "CloudRepair"("projectId", "createdAt");
CREATE INDEX "CloudRepair_projectId_issue_idx" ON "CloudRepair"("projectId", "issue");

ALTER TABLE "CloudRepair" ADD CONSTRAINT "CloudRepair_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
