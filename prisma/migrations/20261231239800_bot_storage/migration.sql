-- AlterTable
ALTER TABLE "Bot" ADD COLUMN     "storage" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "storeId" TEXT;

-- AlterTable
ALTER TABLE "BotConversation" ADD COLUMN     "movedAt" TIMESTAMP(3),
ADD COLUMN     "movedTo" TEXT,
ADD COLUMN     "unstored" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "BotMessage" ADD COLUMN     "unstored" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "BotMeeting" ADD COLUMN     "movedAt" TIMESTAMP(3),
ADD COLUMN     "movedTo" TEXT,
ADD COLUMN     "storedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "BotStore" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "config" JSONB NOT NULL,
    "secret" TEXT,
    "status" TEXT NOT NULL DEFAULT 'new',
    "error" TEXT,
    "failures" INTEGER NOT NULL DEFAULT 0,
    "version" TEXT NOT NULL DEFAULT '',
    "search" BOOLEAN NOT NULL DEFAULT false,
    "retryAt" TIMESTAMP(3),
    "busyUntil" TIMESTAMP(3),
    "checkedAt" TIMESTAMP(3),
    "writtenAt" TIMESTAMP(3),
    "tidiedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BotStore_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BotStoreTask" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "botId" TEXT NOT NULL,
    "removal" JSONB NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "retryAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BotStoreTask_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BotStore_name_key" ON "BotStore"("name");

-- CreateIndex
CREATE INDEX "BotStoreTask_storeId_createdAt_idx" ON "BotStoreTask"("storeId", "createdAt");

-- CreateIndex
CREATE INDEX "BotStoreTask_botId_idx" ON "BotStoreTask"("botId");

-- CreateIndex
CREATE INDEX "Bot_storeId_idx" ON "Bot"("storeId");

-- CreateIndex
CREATE INDEX "BotConversation_botId_unstored_idx" ON "BotConversation"("botId", "unstored");

-- CreateIndex
CREATE INDEX "BotConversation_botId_movedAt_idx" ON "BotConversation"("botId", "movedAt");

-- CreateIndex
CREATE INDEX "BotConversation_movedTo_idx" ON "BotConversation"("movedTo");

-- CreateIndex
CREATE INDEX "BotMeeting_movedTo_idx" ON "BotMeeting"("movedTo");

-- AddForeignKey
ALTER TABLE "Bot" ADD CONSTRAINT "Bot_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "BotStore"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BotStoreTask" ADD CONSTRAINT "BotStoreTask_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "BotStore"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BotConversation" ADD CONSTRAINT "BotConversation_movedTo_fkey" FOREIGN KEY ("movedTo") REFERENCES "BotStore"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BotMeeting" ADD CONSTRAINT "BotMeeting_movedTo_fkey" FOREIGN KEY ("movedTo") REFERENCES "BotStore"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
  CREATE INDEX IF NOT EXISTS "BotMessage_text_trgm_idx" ON "BotMessage" USING gin ("text" gin_trgm_ops);
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_trgm is not available; searching conversations reads every message';
END
$$;
