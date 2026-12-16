ALTER TABLE "CodeRepository" ADD COLUMN "meta" JSONB;

ALTER TABLE "DeployMarker" ADD COLUMN "externalRef" TEXT;

CREATE UNIQUE INDEX "DeployMarker_resourceId_externalRef_key" ON "DeployMarker"("resourceId", "externalRef");
