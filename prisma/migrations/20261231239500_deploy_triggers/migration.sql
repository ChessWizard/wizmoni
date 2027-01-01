-- AlterTable
ALTER TABLE "DeployMarker" ADD COLUMN     "flowsAt" TIMESTAMP(3);

-- Deploys recorded before this version have had their chance to start a flow.
UPDATE "DeployMarker" SET "flowsAt" = "createdAt";

-- CreateIndex
CREATE INDEX "DeployMarker_flowsAt_createdAt_idx" ON "DeployMarker"("flowsAt", "createdAt");
