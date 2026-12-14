-- AlterTable
ALTER TABLE "Incident" ADD COLUMN     "statusComponents" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "statusHidden" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "statusImpact" TEXT;

-- AlterTable
ALTER TABLE "StatusPage" ADD COLUMN     "accent" TEXT,
ADD COLUMN     "autoIncidents" TEXT NOT NULL DEFAULT 'off',
ADD COLUMN     "domain" TEXT,
ADD COLUMN     "layout" TEXT NOT NULL DEFAULT 'standard',
ADD COLUMN     "theme" TEXT NOT NULL DEFAULT 'classic';

-- CreateIndex
CREATE UNIQUE INDEX "StatusPage_domain_key" ON "StatusPage"("domain");
