-- CreateTable
CREATE TABLE "BotFlow" (
    "id" TEXT NOT NULL,
    "botId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL DEFAULT 0,
    "definition" JSONB NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "live" JSONB,
    "version" INTEGER NOT NULL DEFAULT 0,
    "publishedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BotFlow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BotFlowRun" (
    "id" TEXT NOT NULL,
    "botId" TEXT NOT NULL,
    "flowId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "contact" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "startedBy" TEXT NOT NULL DEFAULT 'word',
    "step" TEXT NOT NULL DEFAULT '',
    "state" JSONB NOT NULL,
    "sealed" TEXT,
    "error" TEXT,
    "wakeAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "BotFlowRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BotFlowVisit" (
    "runId" TEXT NOT NULL,
    "flowId" TEXT NOT NULL,
    "stepId" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 1,
    "firstAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BotFlowVisit_pkey" PRIMARY KEY ("runId","flowId","stepId")
);

-- CreateTable
CREATE TABLE "BotFlowSecret" (
    "botId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BotFlowSecret_pkey" PRIMARY KEY ("botId","name")
);

-- CreateIndex
CREATE INDEX "BotFlow_botId_position_idx" ON "BotFlow"("botId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "BotFlow_botId_name_key" ON "BotFlow"("botId", "name");

-- CreateIndex
CREATE INDEX "BotFlowRun_conversationId_updatedAt_idx" ON "BotFlowRun"("conversationId", "updatedAt");

-- CreateIndex
CREATE INDEX "BotFlowRun_flowId_startedAt_idx" ON "BotFlowRun"("flowId", "startedAt");

-- CreateIndex
CREATE INDEX "BotFlowRun_botId_startedAt_idx" ON "BotFlowRun"("botId", "startedAt");

-- CreateIndex
CREATE INDEX "BotFlowRun_status_wakeAt_idx" ON "BotFlowRun"("status", "wakeAt");

-- CreateIndex
CREATE INDEX "BotFlowVisit_flowId_stepId_idx" ON "BotFlowVisit"("flowId", "stepId");

-- AddForeignKey
ALTER TABLE "BotFlow" ADD CONSTRAINT "BotFlow_botId_fkey" FOREIGN KEY ("botId") REFERENCES "Bot"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BotFlowRun" ADD CONSTRAINT "BotFlowRun_flowId_fkey" FOREIGN KEY ("flowId") REFERENCES "BotFlow"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BotFlowRun" ADD CONSTRAINT "BotFlowRun_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "BotConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BotFlowVisit" ADD CONSTRAINT "BotFlowVisit_runId_fkey" FOREIGN KEY ("runId") REFERENCES "BotFlowRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BotFlowVisit" ADD CONSTRAINT "BotFlowVisit_flowId_fkey" FOREIGN KEY ("flowId") REFERENCES "BotFlow"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BotFlowSecret" ADD CONSTRAINT "BotFlowSecret_botId_fkey" FOREIGN KEY ("botId") REFERENCES "Bot"("id") ON DELETE CASCADE ON UPDATE CASCADE;

