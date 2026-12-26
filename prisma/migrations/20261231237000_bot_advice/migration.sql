CREATE TABLE "BotAdvice" (
    "id" TEXT NOT NULL,
    "botId" TEXT,
    "flowId" TEXT,
    "title" TEXT NOT NULL DEFAULT '',
    "engine" TEXT NOT NULL,
    "externalId" TEXT,
    "agentId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BotAdvice_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BotAdviceMessage" (
    "id" TEXT NOT NULL,
    "adviceId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "meta" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BotAdviceMessage_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BotAdviceStep" (
    "id" TEXT NOT NULL,
    "adviceId" TEXT NOT NULL,
    "messageId" TEXT,
    "botId" TEXT,
    "kind" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "draft" JSONB,
    "result" JSONB,
    "error" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BotAdviceStep_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "ClaudeFile" ADD COLUMN "adviceMessageId" TEXT;

CREATE INDEX "BotAdvice_botId_updatedAt_idx" ON "BotAdvice"("botId", "updatedAt");
CREATE INDEX "BotAdvice_flowId_updatedAt_idx" ON "BotAdvice"("flowId", "updatedAt");
CREATE INDEX "BotAdviceMessage_adviceId_createdAt_idx" ON "BotAdviceMessage"("adviceId", "createdAt");
CREATE INDEX "BotAdviceStep_adviceId_createdAt_idx" ON "BotAdviceStep"("adviceId", "createdAt");
CREATE INDEX "ClaudeFile_adviceMessageId_idx" ON "ClaudeFile"("adviceMessageId");

ALTER TABLE "BotAdvice" ADD CONSTRAINT "BotAdvice_botId_fkey" FOREIGN KEY ("botId") REFERENCES "Bot"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BotAdvice" ADD CONSTRAINT "BotAdvice_flowId_fkey" FOREIGN KEY ("flowId") REFERENCES "BotFlow"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BotAdviceMessage" ADD CONSTRAINT "BotAdviceMessage_adviceId_fkey" FOREIGN KEY ("adviceId") REFERENCES "BotAdvice"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BotAdviceStep" ADD CONSTRAINT "BotAdviceStep_adviceId_fkey" FOREIGN KEY ("adviceId") REFERENCES "BotAdvice"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClaudeFile" ADD CONSTRAINT "ClaudeFile_adviceMessageId_fkey" FOREIGN KEY ("adviceMessageId") REFERENCES "BotAdviceMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;
