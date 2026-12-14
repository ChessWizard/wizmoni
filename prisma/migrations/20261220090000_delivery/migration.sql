-- AlterTable
ALTER TABLE "DeployMarker" ADD COLUMN     "pipelineRunId" TEXT;

-- CreateTable
CREATE TABLE "CodeRepository" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "credentialId" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'github',
    "owner" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "externalId" TEXT,
    "defaultBranch" TEXT,
    "url" TEXT,
    "private" BOOLEAN NOT NULL DEFAULT false,
    "description" TEXT,
    "etag" TEXT,
    "syncedAt" TIMESTAMP(3),
    "syncError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CodeRepository_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RepoLink" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "repositoryId" TEXT NOT NULL,
    "resourceId" TEXT NOT NULL,
    "workflow" TEXT,
    "ref" TEXT,
    "environment" TEXT,
    "paths" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "inputs" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RepoLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PipelineRun" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "repositoryId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "attempt" INTEGER NOT NULL DEFAULT 1,
    "workflow" TEXT NOT NULL,
    "workflowPath" TEXT,
    "title" TEXT,
    "event" TEXT NOT NULL,
    "branch" TEXT,
    "sha" TEXT,
    "actor" TEXT,
    "status" TEXT NOT NULL,
    "conclusion" TEXT,
    "url" TEXT,
    "pullNumbers" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "waitingOn" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "deployedAt" TIMESTAMP(3),
    "triggeredById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PipelineRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CodeRepository_projectId_idx" ON "CodeRepository"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "CodeRepository_projectId_provider_owner_name_key" ON "CodeRepository"("projectId", "provider", "owner", "name");

-- CreateIndex
CREATE INDEX "RepoLink_projectId_idx" ON "RepoLink"("projectId");

-- CreateIndex
CREATE INDEX "RepoLink_resourceId_idx" ON "RepoLink"("resourceId");

-- CreateIndex
CREATE UNIQUE INDEX "RepoLink_repositoryId_resourceId_key" ON "RepoLink"("repositoryId", "resourceId");

-- CreateIndex
CREATE INDEX "PipelineRun_projectId_startedAt_idx" ON "PipelineRun"("projectId", "startedAt");

-- CreateIndex
CREATE INDEX "PipelineRun_repositoryId_startedAt_idx" ON "PipelineRun"("repositoryId", "startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "PipelineRun_repositoryId_externalId_key" ON "PipelineRun"("repositoryId", "externalId");

-- CreateIndex
CREATE INDEX "DeployMarker_pipelineRunId_idx" ON "DeployMarker"("pipelineRunId");

-- AddForeignKey
ALTER TABLE "DeployMarker" ADD CONSTRAINT "DeployMarker_pipelineRunId_fkey" FOREIGN KEY ("pipelineRunId") REFERENCES "PipelineRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CodeRepository" ADD CONSTRAINT "CodeRepository_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CodeRepository" ADD CONSTRAINT "CodeRepository_credentialId_fkey" FOREIGN KEY ("credentialId") REFERENCES "Credential"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepoLink" ADD CONSTRAINT "RepoLink_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepoLink" ADD CONSTRAINT "RepoLink_repositoryId_fkey" FOREIGN KEY ("repositoryId") REFERENCES "CodeRepository"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepoLink" ADD CONSTRAINT "RepoLink_resourceId_fkey" FOREIGN KEY ("resourceId") REFERENCES "Resource"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PipelineRun" ADD CONSTRAINT "PipelineRun_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PipelineRun" ADD CONSTRAINT "PipelineRun_repositoryId_fkey" FOREIGN KEY ("repositoryId") REFERENCES "CodeRepository"("id") ON DELETE CASCADE ON UPDATE CASCADE;

