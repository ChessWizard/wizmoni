DROP INDEX "BotConversation_botId_lastMessageAt_idx";
DROP INDEX "BotConversation_botId_movedAt_idx";
DROP INDEX "BotConversation_movedTo_idx";
DROP INDEX "BotConversation_status_lastMessageAt_idx";
CREATE INDEX "BotConversation_botId_lastMessageAt_id_createdAt_idx" ON "BotConversation"("botId", "lastMessageAt", "id", "createdAt");
CREATE INDEX "BotConversation_botId_status_lastMessageAt_id_idx" ON "BotConversation"("botId", "status", "lastMessageAt", "id");
CREATE INDEX "BotConversation_botId_movedAt_createdAt_idx" ON "BotConversation"("botId", "movedAt", "createdAt");
CREATE INDEX "BotConversation_movedTo_botId_idx" ON "BotConversation"("movedTo", "botId");
CREATE INDEX "BotMessage_createdAt_idx" ON "BotMessage" USING BRIN ("createdAt");
CREATE INDEX "BotConversation_phone_idx" ON "BotConversation" ("botId", ("meta" #> ARRAY['phone']::text[])) WHERE "provider" = 'whatsapp';

DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
  CREATE INDEX IF NOT EXISTS "BotConversation_names_trgm_idx" ON "BotConversation" USING gin ("title" gin_trgm_ops, "contactName" gin_trgm_ops);
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_trgm is not available; searching conversations reads every title';
END
$$;
