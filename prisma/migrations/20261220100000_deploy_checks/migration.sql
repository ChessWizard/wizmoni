-- CreateTable
CREATE TABLE "DeployCheck" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "deployId" TEXT NOT NULL,
    "resourceId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "windowMin" INTEGER NOT NULL,
    "results" JSONB NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeployCheck_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DeployCheck_deployId_key" ON "DeployCheck"("deployId");

-- CreateIndex
CREATE INDEX "DeployCheck_projectId_checkedAt_idx" ON "DeployCheck"("projectId", "checkedAt");

-- CreateIndex
CREATE INDEX "DeployCheck_resourceId_checkedAt_idx" ON "DeployCheck"("resourceId", "checkedAt");

-- AddForeignKey
ALTER TABLE "DeployCheck" ADD CONSTRAINT "DeployCheck_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeployCheck" ADD CONSTRAINT "DeployCheck_deployId_fkey" FOREIGN KEY ("deployId") REFERENCES "DeployMarker"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeployCheck" ADD CONSTRAINT "DeployCheck_resourceId_fkey" FOREIGN KEY ("resourceId") REFERENCES "Resource"("id") ON DELETE CASCADE ON UPDATE CASCADE;

