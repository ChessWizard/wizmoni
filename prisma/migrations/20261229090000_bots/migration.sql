-- CreateTable
CREATE TABLE "Bot" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "purpose" TEXT NOT NULL DEFAULT 'custom',
    "audience" TEXT NOT NULL DEFAULT 'internal',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "config" JSONB NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Bot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BotGrant" (
    "botId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'custom',
    "scopes" TEXT[],
    "resources" TEXT[],

    CONSTRAINT "BotGrant_pkey" PRIMARY KEY ("botId","projectId")
);

-- CreateTable
CREATE TABLE "BotChannel" (
    "id" TEXT NOT NULL,
    "botId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "secret" TEXT NOT NULL,
    "config" JSONB NOT NULL,
    "externalId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'idle',
    "lastError" TEXT,
    "connectedAt" TIMESTAMP(3),
    "lastEventAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BotChannel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BotKnowledge" (
    "id" TEXT NOT NULL,
    "botId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BotKnowledge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BotConversation" (
    "id" TEXT NOT NULL,
    "botId" TEXT NOT NULL,
    "channelId" TEXT,
    "provider" TEXT NOT NULL,
    "externalKey" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "contactName" TEXT NOT NULL DEFAULT '',
    "contactKey" TEXT NOT NULL DEFAULT '',
    "userId" TEXT,
    "projectId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'open',
    "messageCount" INTEGER NOT NULL DEFAULT 0,
    "meta" JSONB,
    "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BotConversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BotMessage" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "author" TEXT NOT NULL DEFAULT '',
    "text" TEXT NOT NULL,
    "externalId" TEXT,
    "meta" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BotMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BotSession" (
    "conversationId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,

    CONSTRAINT "BotSession_pkey" PRIMARY KEY ("conversationId","projectId")
);

-- CreateTable
CREATE TABLE "BotUsage" (
    "botId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "messages" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "BotUsage_pkey" PRIMARY KEY ("botId","day","key")
);

-- CreateIndex
CREATE UNIQUE INDEX "Bot_name_key" ON "Bot"("name");

-- CreateIndex
CREATE INDEX "BotGrant_projectId_idx" ON "BotGrant"("projectId");

-- CreateIndex
CREATE INDEX "BotChannel_botId_idx" ON "BotChannel"("botId");

-- CreateIndex
CREATE UNIQUE INDEX "BotChannel_provider_externalId_key" ON "BotChannel"("provider", "externalId");

-- CreateIndex
CREATE INDEX "BotKnowledge_botId_position_idx" ON "BotKnowledge"("botId", "position");

-- CreateIndex
CREATE INDEX "BotConversation_botId_lastMessageAt_idx" ON "BotConversation"("botId", "lastMessageAt");

-- CreateIndex
CREATE INDEX "BotConversation_status_lastMessageAt_idx" ON "BotConversation"("status", "lastMessageAt");

-- CreateIndex
CREATE UNIQUE INDEX "BotConversation_botId_provider_externalKey_key" ON "BotConversation"("botId", "provider", "externalKey");

-- CreateIndex
CREATE INDEX "BotMessage_conversationId_createdAt_idx" ON "BotMessage"("conversationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "BotMessage_conversationId_externalId_key" ON "BotMessage"("conversationId", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "BotSession_sessionId_key" ON "BotSession"("sessionId");

-- AddForeignKey
ALTER TABLE "BotGrant" ADD CONSTRAINT "BotGrant_botId_fkey" FOREIGN KEY ("botId") REFERENCES "Bot"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BotGrant" ADD CONSTRAINT "BotGrant_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BotChannel" ADD CONSTRAINT "BotChannel_botId_fkey" FOREIGN KEY ("botId") REFERENCES "Bot"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BotKnowledge" ADD CONSTRAINT "BotKnowledge_botId_fkey" FOREIGN KEY ("botId") REFERENCES "Bot"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BotConversation" ADD CONSTRAINT "BotConversation_botId_fkey" FOREIGN KEY ("botId") REFERENCES "Bot"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BotConversation" ADD CONSTRAINT "BotConversation_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "BotChannel"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BotMessage" ADD CONSTRAINT "BotMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "BotConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BotSession" ADD CONSTRAINT "BotSession_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "BotConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BotSession" ADD CONSTRAINT "BotSession_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "ChatSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BotUsage" ADD CONSTRAINT "BotUsage_botId_fkey" FOREIGN KEY ("botId") REFERENCES "Bot"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- MigrateData
INSERT INTO "Bot" ("id", "name", "description", "purpose", "audience", "enabled", "config", "createdById", "createdAt", "updatedAt")
SELECT
    "id",
    "name",
    '',
    'custom',
    'internal',
    "enabled",
    jsonb_build_object(
        'persona', COALESCE("config"->>'purpose', ''),
        'greeting', '',
        'language', COALESCE("config"->>'language', 'auto'),
        'tone', 'technical',
        'answerLength', 'medium',
        'unknownPolicy', 'say',
        'handoffMessage', '',
        'actions', CASE COALESCE("config"->>'access', 'propose') WHEN 'read' THEN 'none' WHEN 'apply' THEN 'apply' ELSE 'propose' END,
        'model', "config"->'model',
        'effort', "config"->'effort',
        'dailyMessages', COALESCE(("config"->>'dailyMessages')::INTEGER, 300),
        'contactDailyMessages', COALESCE(("config"->>'userDailyMessages')::INTEGER, 60)
    ),
    "createdById",
    "createdAt",
    "updatedAt"
FROM "SlackBot";

-- MigrateData
INSERT INTO "BotGrant" ("botId", "projectId", "role", "scopes", "resources")
SELECT
    s."id",
    p."id",
    CASE WHEN NOT (s."config" ? 'scopes') OR jsonb_array_length(s."config"->'scopes') = 12 THEN 'full' ELSE 'custom' END,
    CASE
        WHEN s."config" ? 'scopes' THEN ARRAY(SELECT jsonb_array_elements_text(s."config"->'scopes'))
        ELSE ARRAY['status', 'resources', 'findings', 'incidents', 'metrics', 'logs', 'automation', 'delivery', 'tests', 'jobs', 'costs', 'dashboards']
    END,
    ARRAY[]::TEXT[]
FROM "SlackBot" s
CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(s."config"->'projectIds', '[]'::JSONB)) AS ids("projectId")
JOIN "Project" p ON p."id" = ids."projectId";

-- MigrateData
INSERT INTO "BotChannel" ("id", "botId", "provider", "enabled", "secret", "config", "externalId", "status", "lastError", "createdAt", "updatedAt")
SELECT
    "id" || 'c',
    "id",
    'slack',
    true,
    "secret",
    jsonb_build_object(
        'channels', COALESCE("config"->'channels', '[]'::JSONB),
        'allowDms', COALESCE("config"->'allowDms', 'true'::JSONB),
        'askers', 'members',
        'userIds', COALESCE("config"->'userIds', '[]'::JSONB),
        'defaultProjectId', "config"->'defaultProjectId',
        'channelProjects', COALESCE("config"->'channelProjects', '{}'::JSONB),
        'teamId', COALESCE("teamId", ''),
        'teamName', COALESCE("teamName", ''),
        'botUserId', COALESCE("botUserId", '')
    ),
    CASE
        WHEN "teamId" IS NOT NULL AND "botUserId" IS NOT NULL AND ROW_NUMBER() OVER (PARTITION BY "teamId", "botUserId" ORDER BY "createdAt", "id") = 1 THEN "teamId" || ':' || "botUserId"
        ELSE NULL
    END,
    'idle',
    "lastError",
    "createdAt",
    "updatedAt"
FROM "SlackBot";

-- DropForeignKey
ALTER TABLE "SlackThread" DROP CONSTRAINT "SlackThread_botId_fkey";

-- DropForeignKey
ALTER TABLE "SlackThread" DROP CONSTRAINT "SlackThread_sessionId_fkey";

-- DropForeignKey
ALTER TABLE "SlackUsage" DROP CONSTRAINT "SlackUsage_botId_fkey";

-- DropTable
DROP TABLE "SlackBot";

-- DropTable
DROP TABLE "SlackThread";

-- DropTable
DROP TABLE "SlackUsage";
