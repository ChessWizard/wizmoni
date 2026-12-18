-- CreateTable
CREATE TABLE "DeployFlow" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "definition" JSONB NOT NULL,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DeployFlow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeployFlowRun" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "flowId" TEXT,
    "scheduleId" TEXT,
    "name" TEXT NOT NULL,
    "definition" JSONB NOT NULL,
    "selection" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" TEXT NOT NULL DEFAULT 'running',
    "trigger" TEXT NOT NULL DEFAULT 'manual',
    "steps" JSONB NOT NULL,
    "preflight" JSONB NOT NULL DEFAULT '[]',
    "error" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "startedById" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DeployFlowRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeploySchedule" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "flowId" TEXT,
    "linkIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "selection" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "verify" BOOLEAN NOT NULL DEFAULT true,
    "cron" TEXT,
    "runAt" TIMESTAMP(3),
    "timeZone" TEXT NOT NULL DEFAULT 'UTC',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "skipIfIncident" BOOLEAN NOT NULL DEFAULT true,
    "nextRunAt" TIMESTAMP(3),
    "lastRunAt" TIMESTAMP(3),
    "lastRunId" TEXT,
    "lastResult" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DeploySchedule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DeployFlow_projectId_name_key" ON "DeployFlow"("projectId", "name");

-- CreateIndex
CREATE INDEX "DeployFlowRun_projectId_startedAt_idx" ON "DeployFlowRun"("projectId", "startedAt");

-- CreateIndex
CREATE INDEX "DeployFlowRun_flowId_startedAt_idx" ON "DeployFlowRun"("flowId", "startedAt");

-- CreateIndex
CREATE INDEX "DeployFlowRun_status_idx" ON "DeployFlowRun"("status");

-- CreateIndex
CREATE INDEX "DeploySchedule_projectId_idx" ON "DeploySchedule"("projectId");

-- CreateIndex
CREATE INDEX "DeploySchedule_enabled_nextRunAt_idx" ON "DeploySchedule"("enabled", "nextRunAt");

-- AddForeignKey
ALTER TABLE "DeployFlow" ADD CONSTRAINT "DeployFlow_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeployFlowRun" ADD CONSTRAINT "DeployFlowRun_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeployFlowRun" ADD CONSTRAINT "DeployFlowRun_flowId_fkey" FOREIGN KEY ("flowId") REFERENCES "DeployFlow"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeploySchedule" ADD CONSTRAINT "DeploySchedule_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeploySchedule" ADD CONSTRAINT "DeploySchedule_flowId_fkey" FOREIGN KEY ("flowId") REFERENCES "DeployFlow"("id") ON DELETE CASCADE ON UPDATE CASCADE;

