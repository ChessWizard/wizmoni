-- AlterTable
ALTER TABLE "Invitation" ADD COLUMN     "allProjects" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "projects" JSONB NOT NULL DEFAULT '[]';

-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "claims" JSONB;

-- AlterTable
ALTER TABLE "ProjectMember" ADD COLUMN     "claims" JSONB;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "allProjects" BOOLEAN NOT NULL DEFAULT false;

UPDATE "User" SET "allProjects" = true;

UPDATE "Invitation" SET "allProjects" = true WHERE "acceptedAt" IS NULL AND "revokedAt" IS NULL;
