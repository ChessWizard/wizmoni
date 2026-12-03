-- Resolved findings are listed newest first, a page at a time.
CREATE INDEX "Finding_projectId_status_resolvedAt_idx" ON "Finding"("projectId", "status", "resolvedAt");
