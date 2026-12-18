-- CreateTable
CREATE TABLE "SlackBot" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "secret" TEXT NOT NULL,
    "config" JSONB NOT NULL,
    "teamId" TEXT,
    "teamName" TEXT,
    "botUserId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'idle',
    "lastError" TEXT,
    "connectedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SlackBot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SlackThread" (
    "id" TEXT NOT NULL,
    "botId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "threadTs" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SlackThread_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SlackUsage" (
    "botId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "userKey" TEXT NOT NULL,
    "messages" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "SlackUsage_pkey" PRIMARY KEY ("botId","day","userKey")
);

-- CreateIndex
CREATE UNIQUE INDEX "SlackBot_name_key" ON "SlackBot"("name");

-- CreateIndex
CREATE INDEX "SlackThread_sessionId_idx" ON "SlackThread"("sessionId");

-- CreateIndex
CREATE UNIQUE INDEX "SlackThread_botId_channelId_threadTs_key" ON "SlackThread"("botId", "channelId", "threadTs");

-- AddForeignKey
ALTER TABLE "SlackThread" ADD CONSTRAINT "SlackThread_botId_fkey" FOREIGN KEY ("botId") REFERENCES "SlackBot"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SlackThread" ADD CONSTRAINT "SlackThread_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "ChatSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SlackUsage" ADD CONSTRAINT "SlackUsage_botId_fkey" FOREIGN KEY ("botId") REFERENCES "SlackBot"("id") ON DELETE CASCADE ON UPDATE CASCADE;
