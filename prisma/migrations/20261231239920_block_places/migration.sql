ALTER TABLE "SecurityBlock" ADD COLUMN "appliedAt" TIMESTAMP(3),
ADD COLUMN "placeId" TEXT;

CREATE TABLE "SecurityBlockPlace" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "resourceId" TEXT,
    "config" JSONB NOT NULL DEFAULT '{}',
    "target" TEXT NOT NULL DEFAULT '',
    "byDefault" BOOLEAN NOT NULL DEFAULT true,
    "state" JSONB NOT NULL DEFAULT '{}',
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SecurityBlockPlace_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SecurityBlockPlace_projectId_idx" ON "SecurityBlockPlace"("projectId");
CREATE INDEX "SecurityBlockPlace_target_idx" ON "SecurityBlockPlace"("target");
CREATE INDEX "SecurityBlock_placeId_status_idx" ON "SecurityBlock"("placeId", "status");

ALTER TABLE "SecurityBlock" ADD CONSTRAINT "SecurityBlock_placeId_fkey" FOREIGN KEY ("placeId") REFERENCES "SecurityBlockPlace"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SecurityBlockPlace" ADD CONSTRAINT "SecurityBlockPlace_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SecurityBlockPlace" ADD CONSTRAINT "SecurityBlockPlace_resourceId_fkey" FOREIGN KEY ("resourceId") REFERENCES "Resource"("id") ON DELETE CASCADE ON UPDATE CASCADE;
