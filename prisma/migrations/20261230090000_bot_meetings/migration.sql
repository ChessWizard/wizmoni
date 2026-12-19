-- CreateTable
CREATE TABLE "BotMeeting" (
    "id" TEXT NOT NULL,
    "botId" TEXT NOT NULL,
    "channelId" TEXT,
    "externalId" TEXT,
    "meetingUrl" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'chat',
    "status" TEXT NOT NULL DEFAULT 'joining',
    "projectId" TEXT,
    "joinAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "answers" INTEGER NOT NULL DEFAULT 0,
    "report" JSONB,
    "reportStatus" TEXT NOT NULL DEFAULT 'none',
    "reportError" TEXT,
    "reportAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BotMeeting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BotUtterance" (
    "id" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "speaker" TEXT NOT NULL DEFAULT '',
    "text" TEXT NOT NULL,
    "externalId" TEXT,
    "meta" JSONB,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BotUtterance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BotActionItem" (
    "id" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "owner" TEXT NOT NULL DEFAULT '',
    "due" TEXT NOT NULL DEFAULT '',
    "done" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BotActionItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BotMeeting_botId_createdAt_idx" ON "BotMeeting"("botId", "createdAt");

-- CreateIndex
CREATE INDEX "BotMeeting_channelId_externalId_idx" ON "BotMeeting"("channelId", "externalId");

-- CreateIndex
CREATE INDEX "BotMeeting_status_idx" ON "BotMeeting"("status");

-- CreateIndex
CREATE INDEX "BotUtterance_meetingId_at_idx" ON "BotUtterance"("meetingId", "at");

-- CreateIndex
CREATE UNIQUE INDEX "BotUtterance_meetingId_externalId_key" ON "BotUtterance"("meetingId", "externalId");

-- CreateIndex
CREATE INDEX "BotActionItem_meetingId_position_idx" ON "BotActionItem"("meetingId", "position");

-- AddForeignKey
ALTER TABLE "BotMeeting" ADD CONSTRAINT "BotMeeting_botId_fkey" FOREIGN KEY ("botId") REFERENCES "Bot"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BotMeeting" ADD CONSTRAINT "BotMeeting_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "BotChannel"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BotUtterance" ADD CONSTRAINT "BotUtterance_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "BotMeeting"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BotActionItem" ADD CONSTRAINT "BotActionItem_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "BotMeeting"("id") ON DELETE CASCADE ON UPDATE CASCADE;

