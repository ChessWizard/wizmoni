-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "planningSettings" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "Relation" ADD COLUMN     "resilience" JSONB NOT NULL DEFAULT '{}';

-- CreateTable
CREATE TABLE "LoadTest" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "resourceId" TEXT,
    "name" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3) NOT NULL,
    "summary" JSONB NOT NULL,
    "instances" INTEGER,
    "analysis" JSONB NOT NULL DEFAULT '{}',
    "appliedAt" TIMESTAMP(3),
    "appliedRate" DOUBLE PRECISION,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LoadTest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChaosExperiment" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "hypothesis" TEXT NOT NULL DEFAULT '',
    "fault" JSONB NOT NULL,
    "durationMin" INTEGER NOT NULL,
    "recoveryMin" INTEGER NOT NULL DEFAULT 15,
    "expectations" JSONB NOT NULL DEFAULT '[]',
    "guardrails" JSONB NOT NULL DEFAULT '[]',
    "quietAlerts" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChaosExperiment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChaosRun" (
    "id" TEXT NOT NULL,
    "experimentId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "verdict" TEXT,
    "endReason" TEXT,
    "plan" JSONB NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "recoveredAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "rollback" JSONB NOT NULL DEFAULT '{}',
    "abortDetail" TEXT,
    "result" JSONB NOT NULL DEFAULT '{}',
    "startedById" TEXT,

    CONSTRAINT "ChaosRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LoadTest_projectId_endedAt_idx" ON "LoadTest"("projectId", "endedAt");

-- CreateIndex
CREATE INDEX "LoadTest_resourceId_idx" ON "LoadTest"("resourceId");

-- CreateIndex
CREATE INDEX "ChaosExperiment_projectId_idx" ON "ChaosExperiment"("projectId");

-- CreateIndex
CREATE INDEX "ChaosRun_projectId_startedAt_idx" ON "ChaosRun"("projectId", "startedAt");

-- CreateIndex
CREATE INDEX "ChaosRun_status_idx" ON "ChaosRun"("status");

-- CreateIndex
CREATE INDEX "ChaosRun_experimentId_idx" ON "ChaosRun"("experimentId");

-- AddForeignKey
ALTER TABLE "LoadTest" ADD CONSTRAINT "LoadTest_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoadTest" ADD CONSTRAINT "LoadTest_resourceId_fkey" FOREIGN KEY ("resourceId") REFERENCES "Resource"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChaosExperiment" ADD CONSTRAINT "ChaosExperiment_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChaosRun" ADD CONSTRAINT "ChaosRun_experimentId_fkey" FOREIGN KEY ("experimentId") REFERENCES "ChaosExperiment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChaosRun" ADD CONSTRAINT "ChaosRun_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

