CREATE INDEX "FlowRun_projectId_at_idx" ON "FlowRun"("projectId", "at");

CREATE INDEX "BackupRun_projectId_startedAt_idx" ON "BackupRun"("projectId", "startedAt");
