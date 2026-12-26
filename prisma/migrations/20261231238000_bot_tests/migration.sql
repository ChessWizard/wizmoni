ALTER TABLE "BotFlow" ADD COLUMN "timing" JSONB NOT NULL DEFAULT '{}';

ALTER TABLE "BotFlowRun" ADD COLUMN "testId" TEXT,
ADD COLUMN "testPart" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "BotConversation" ADD COLUMN "testId" TEXT;

CREATE TABLE "BotTest" (
    "id" TEXT NOT NULL,
    "botId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "start" TEXT NOT NULL DEFAULT 'now',
    "parts" JSONB NOT NULL,
    "flows" JSONB NOT NULL,
    "values" JSONB NOT NULL DEFAULT '{}',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "BotTest_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BotTestTarget" (
    "id" TEXT NOT NULL,
    "testId" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "name" TEXT NOT NULL DEFAULT '',
    "phone" TEXT NOT NULL,
    "userId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'waiting',
    "part" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "conversationId" TEXT,
    "heardAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BotTestTarget_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BotTestNumber" (
    "id" TEXT NOT NULL,
    "botId" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "phone" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BotTestNumber_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "BotTest_botId_createdAt_idx" ON "BotTest"("botId", "createdAt");
CREATE INDEX "BotTest_channelId_status_idx" ON "BotTest"("channelId", "status");
CREATE UNIQUE INDEX "BotTestTarget_conversationId_key" ON "BotTestTarget"("conversationId");
CREATE UNIQUE INDEX "BotTestTarget_testId_phone_key" ON "BotTestTarget"("testId", "phone");
CREATE INDEX "BotTestTarget_phone_idx" ON "BotTestTarget"("phone");
CREATE INDEX "BotTestTarget_userId_idx" ON "BotTestTarget"("userId");
CREATE UNIQUE INDEX "BotTestNumber_botId_phone_key" ON "BotTestNumber"("botId", "phone");
CREATE INDEX "BotFlowRun_testId_idx" ON "BotFlowRun"("testId");
CREATE INDEX "BotConversation_testId_idx" ON "BotConversation"("testId");

ALTER TABLE "BotTest" ADD CONSTRAINT "BotTest_botId_fkey" FOREIGN KEY ("botId") REFERENCES "Bot"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BotTest" ADD CONSTRAINT "BotTest_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "BotChannel"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BotConversation" ADD CONSTRAINT "BotConversation_testId_fkey" FOREIGN KEY ("testId") REFERENCES "BotTest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BotFlowRun" ADD CONSTRAINT "BotFlowRun_testId_fkey" FOREIGN KEY ("testId") REFERENCES "BotTest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BotTestTarget" ADD CONSTRAINT "BotTestTarget_testId_fkey" FOREIGN KEY ("testId") REFERENCES "BotTest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BotTestTarget" ADD CONSTRAINT "BotTestTarget_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "BotConversation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "BotTestNumber" ADD CONSTRAINT "BotTestNumber_botId_fkey" FOREIGN KEY ("botId") REFERENCES "Bot"("id") ON DELETE CASCADE ON UPDATE CASCADE;
