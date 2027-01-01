ALTER TABLE "ClaudeFile" ADD COLUMN "botMessageId" TEXT;
ALTER TABLE "BotConversation" ADD COLUMN "busyUntil" TIMESTAMP(3);

CREATE TABLE "BotTicket" (
    "id" TEXT NOT NULL,
    "botId" TEXT NOT NULL,
    "channelId" TEXT,
    "conversationId" TEXT,
    "number" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'open',
    "priority" TEXT NOT NULL DEFAULT 'normal',
    "assignee" TEXT NOT NULL DEFAULT '',
    "requester" JSONB,
    "fields" JSONB,
    "labels" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "reference" TEXT,
    "room" TEXT NOT NULL,
    "messageTs" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "BotTicket_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BotTicketEntry" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "author" TEXT NOT NULL DEFAULT '',
    "text" TEXT NOT NULL DEFAULT '',
    "externalId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BotTicketEntry_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ApiKey" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "last4" TEXT NOT NULL,
    "value" TEXT,
    "scopes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "allBots" BOOLEAN NOT NULL DEFAULT false,
    "botIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "origins" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "networks" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "lastUsedAt" TIMESTAMP(3),

    CONSTRAINT "ApiKey_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ApiSession" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "botId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "keyId" TEXT NOT NULL,
    "openedById" TEXT,
    "contactKey" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "email" TEXT NOT NULL DEFAULT '',
    "attributes" JSONB,
    "origin" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "lastUsedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "ApiSession_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ApiEvent" (
    "id" BIGSERIAL NOT NULL,
    "type" TEXT NOT NULL,
    "botId" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT '',
    "subjectId" TEXT NOT NULL,
    "partId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApiEvent_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ApiRequest" (
    "keyId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "status" INTEGER,
    "body" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApiRequest_pkey" PRIMARY KEY ("keyId","key")
);

CREATE TABLE "ApiRate" (
    "key" TEXT NOT NULL,
    "window" TIMESTAMP(3) NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ApiRate_pkey" PRIMARY KEY ("key","window")
);

CREATE TABLE "ApiServer" (
    "id" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL DEFAULT '',
    "startedAt" TIMESTAMP(3) NOT NULL,
    "seenAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApiServer_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "BotTicket_botId_status_createdAt_idx" ON "BotTicket"("botId", "status", "createdAt");
CREATE INDEX "BotTicket_room_messageTs_idx" ON "BotTicket"("room", "messageTs");
CREATE INDEX "BotTicket_conversationId_idx" ON "BotTicket"("conversationId");
CREATE UNIQUE INDEX "BotTicket_botId_number_key" ON "BotTicket"("botId", "number");
CREATE UNIQUE INDEX "BotTicket_botId_reference_key" ON "BotTicket"("botId", "reference");
CREATE INDEX "BotTicketEntry_ticketId_createdAt_idx" ON "BotTicketEntry"("ticketId", "createdAt");
CREATE UNIQUE INDEX "BotTicketEntry_ticketId_externalId_key" ON "BotTicketEntry"("ticketId", "externalId");
CREATE UNIQUE INDEX "ApiKey_keyHash_key" ON "ApiKey"("keyHash");
CREATE INDEX "ApiKey_kind_revokedAt_idx" ON "ApiKey"("kind", "revokedAt");
CREATE UNIQUE INDEX "ApiSession_tokenHash_key" ON "ApiSession"("tokenHash");
CREATE INDEX "ApiSession_botId_contactKey_idx" ON "ApiSession"("botId", "contactKey");
CREATE INDEX "ApiSession_keyId_idx" ON "ApiSession"("keyId");
CREATE INDEX "ApiSession_openedById_idx" ON "ApiSession"("openedById");
CREATE INDEX "ApiSession_expiresAt_idx" ON "ApiSession"("expiresAt");
CREATE INDEX "ApiEvent_botId_id_idx" ON "ApiEvent"("botId", "id");
CREATE INDEX "ApiEvent_createdAt_idx" ON "ApiEvent"("createdAt");
CREATE INDEX "ApiRequest_expiresAt_idx" ON "ApiRequest"("expiresAt");
CREATE INDEX "ApiRate_window_idx" ON "ApiRate"("window");
CREATE INDEX "ApiServer_seenAt_idx" ON "ApiServer"("seenAt");
CREATE INDEX "ClaudeFile_botMessageId_idx" ON "ClaudeFile"("botMessageId");
CREATE INDEX "BotConversation_botId_contactKey_idx" ON "BotConversation"("botId", "contactKey");

ALTER TABLE "ClaudeFile" ADD CONSTRAINT "ClaudeFile_botMessageId_fkey" FOREIGN KEY ("botMessageId") REFERENCES "BotMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BotTicket" ADD CONSTRAINT "BotTicket_botId_fkey" FOREIGN KEY ("botId") REFERENCES "Bot"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BotTicket" ADD CONSTRAINT "BotTicket_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "BotChannel"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "BotTicket" ADD CONSTRAINT "BotTicket_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "BotConversation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "BotTicketEntry" ADD CONSTRAINT "BotTicketEntry_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "BotTicket"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ApiSession" ADD CONSTRAINT "ApiSession_botId_fkey" FOREIGN KEY ("botId") REFERENCES "Bot"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ApiSession" ADD CONSTRAINT "ApiSession_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "BotChannel"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ApiSession" ADD CONSTRAINT "ApiSession_keyId_fkey" FOREIGN KEY ("keyId") REFERENCES "ApiKey"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ApiSession" ADD CONSTRAINT "ApiSession_openedById_fkey" FOREIGN KEY ("openedById") REFERENCES "ApiKey"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ApiEvent" ADD CONSTRAINT "ApiEvent_botId_fkey" FOREIGN KEY ("botId") REFERENCES "Bot"("id") ON DELETE CASCADE ON UPDATE CASCADE;
