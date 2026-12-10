-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "topologyLayout" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "Resource" ADD COLUMN     "clusterId" TEXT;

-- CreateIndex
CREATE INDEX "Resource_clusterId_idx" ON "Resource"("clusterId");

-- AddForeignKey
ALTER TABLE "Resource" ADD CONSTRAINT "Resource_clusterId_fkey" FOREIGN KEY ("clusterId") REFERENCES "Resource"("id") ON DELETE SET NULL ON UPDATE CASCADE;
