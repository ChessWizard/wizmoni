-- AlterTable
ALTER TABLE "Resource" ADD COLUMN     "kindKept" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "stackId" TEXT;

-- CreateIndex
CREATE INDEX "Resource_stackId_idx" ON "Resource"("stackId");

-- AddForeignKey
ALTER TABLE "Resource" ADD CONSTRAINT "Resource_stackId_fkey" FOREIGN KEY ("stackId") REFERENCES "Resource"("id") ON DELETE SET NULL ON UPDATE CASCADE;
