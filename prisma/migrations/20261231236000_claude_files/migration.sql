CREATE TABLE "ClaudeFile" (
    "id" TEXT NOT NULL,
    "projectId" TEXT,
    "ownerId" TEXT,
    "place" TEXT NOT NULL,
    "origin" TEXT NOT NULL DEFAULT 'person',
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "mediaType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "masked" INTEGER NOT NULL DEFAULT 0,
    "data" BYTEA NOT NULL,
    "messageId" TEXT,
    "analysisId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClaudeFile_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ClaudeFile_messageId_idx" ON "ClaudeFile"("messageId");
CREATE INDEX "ClaudeFile_analysisId_idx" ON "ClaudeFile"("analysisId");
CREATE INDEX "ClaudeFile_ownerId_createdAt_idx" ON "ClaudeFile"("ownerId", "createdAt");
CREATE INDEX "ClaudeFile_projectId_idx" ON "ClaudeFile"("projectId");

ALTER TABLE "ClaudeFile" ADD CONSTRAINT "ClaudeFile_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClaudeFile" ADD CONSTRAINT "ClaudeFile_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "ChatMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClaudeFile" ADD CONSTRAINT "ClaudeFile_analysisId_fkey" FOREIGN KEY ("analysisId") REFERENCES "Analysis"("id") ON DELETE CASCADE ON UPDATE CASCADE;
