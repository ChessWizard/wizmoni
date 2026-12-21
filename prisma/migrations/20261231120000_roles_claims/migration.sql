ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'EDITOR';
ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'SUPPORT';

ALTER TABLE "User" ADD COLUMN "claims" JSONB;

CREATE TABLE "RoleTemplate" (
    "role" TEXT NOT NULL,
    "claims" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedById" TEXT,
    CONSTRAINT "RoleTemplate_pkey" PRIMARY KEY ("role")
);
