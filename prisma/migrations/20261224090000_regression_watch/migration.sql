ALTER TABLE "Project" ADD COLUMN "deliverySettings" JSONB NOT NULL DEFAULT '{}';

ALTER TABLE "DeployCheck" ADD COLUMN "settleMin" INTEGER NOT NULL DEFAULT 2,
ADD COLUMN "initial" JSONB,
ADD COLUMN "loadChangePct" DOUBLE PRECISION,
ADD COLUMN "confirmAt" TIMESTAMP(3);

CREATE INDEX "DeployCheck_status_confirmAt_idx" ON "DeployCheck"("status", "confirmAt");
