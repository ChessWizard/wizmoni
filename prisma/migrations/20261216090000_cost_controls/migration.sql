-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "costSettings" JSONB NOT NULL DEFAULT '{}';

-- CreateTable
CREATE TABLE "CostBudget" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "currency" TEXT NOT NULL,
    "scope" TEXT NOT NULL DEFAULT 'project',
    "resourceId" TEXT,
    "service" TEXT,
    "thresholds" JSONB NOT NULL DEFAULT '[50, 90, 100]',
    "forecast" BOOLEAN NOT NULL DEFAULT true,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CostBudget_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CostSaving" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "account" TEXT NOT NULL,
    "location" TEXT NOT NULL,
    "resourceId" TEXT,
    "detail" JSONB NOT NULL,
    "monthly" DOUBLE PRECISION,
    "currency" TEXT,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dismissedAt" TIMESTAMP(3),
    "dismissedBy" TEXT,
    "note" TEXT,

    CONSTRAINT "CostSaving_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CostBudget_projectId_name_key" ON "CostBudget"("projectId", "name");

-- CreateIndex
CREATE INDEX "CostSaving_projectId_kind_idx" ON "CostSaving"("projectId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "CostSaving_projectId_key_key" ON "CostSaving"("projectId", "key");

-- AddForeignKey
ALTER TABLE "CostBudget" ADD CONSTRAINT "CostBudget_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CostBudget" ADD CONSTRAINT "CostBudget_resourceId_fkey" FOREIGN KEY ("resourceId") REFERENCES "Resource"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CostSaving" ADD CONSTRAINT "CostSaving_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CostSaving" ADD CONSTRAINT "CostSaving_resourceId_fkey" FOREIGN KEY ("resourceId") REFERENCES "Resource"("id") ON DELETE CASCADE ON UPDATE CASCADE;

