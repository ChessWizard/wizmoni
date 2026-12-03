-- Quieter findings: remember what was announced and how often a finding came back.
ALTER TABLE "Finding" ADD COLUMN "notifiedSeverity" "Severity",
ADD COLUMN "reopens" INTEGER NOT NULL DEFAULT 0;

-- What an analysis looked at, what it was asked, and whether a playbook answered it.
ALTER TABLE "Analysis" ADD COLUMN "input" JSONB,
ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'finding',
ADD COLUMN "playbookId" TEXT,
ADD COLUMN "reused" BOOLEAN NOT NULL DEFAULT false;

UPDATE "Analysis" SET "kind" = 'project' WHERE "trigger" = 'review' OR ("findingId" IS NULL AND "resourceId" IS NULL);
UPDATE "Analysis" SET "kind" = 'resource' WHERE "findingId" IS NULL AND "resourceId" IS NOT NULL AND "trigger" <> 'review';

-- The action plan a notification carried when it was sent.
ALTER TABLE "Notification" ADD COLUMN "actions" JSONB,
ADD COLUMN "analysisId" TEXT;

CREATE TABLE "Playbook" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "signature" TEXT NOT NULL,
    "ruleKey" TEXT NOT NULL,
    "resourceId" TEXT,
    "summary" TEXT NOT NULL,
    "risk" TEXT NOT NULL,
    "causes" JSONB NOT NULL,
    "actions" JSONB NOT NULL,
    "watch" JSONB NOT NULL,
    "model" TEXT,
    "sourceAnalysisId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "uses" INTEGER NOT NULL DEFAULT 0,
    "lastUsedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Playbook_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Invitation" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT,
    "role" "UserRole" NOT NULL DEFAULT 'VIEWER',
    "tokenHash" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "userId" TEXT,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "Invitation_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Analysis_projectId_kind_createdAt_idx" ON "Analysis"("projectId", "kind", "createdAt");
CREATE UNIQUE INDEX "Playbook_projectId_signature_key" ON "Playbook"("projectId", "signature");
CREATE UNIQUE INDEX "Invitation_tokenHash_key" ON "Invitation"("tokenHash");
CREATE INDEX "Invitation_email_idx" ON "Invitation"("email");

ALTER TABLE "Playbook" ADD CONSTRAINT "Playbook_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
