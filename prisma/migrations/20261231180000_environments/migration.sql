-- CreateTable
CREATE TABLE "SecretStore" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "config" JSONB NOT NULL,
    "secret" TEXT,
    "credentialId" TEXT,
    "checkedAt" TIMESTAMP(3),
    "checkError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SecretStore_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AppEnvironment" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "stage" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "protected" BOOLEAN NOT NULL DEFAULT false,
    "revealable" BOOLEAN NOT NULL DEFAULT false,
    "rank" INTEGER NOT NULL DEFAULT 0,
    "storeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AppEnvironment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EnvEntry" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "version" INTEGER NOT NULL DEFAULT 0,
    "print" TEXT NOT NULL DEFAULT '',
    "size" INTEGER NOT NULL DEFAULT 0,
    "facts" JSONB NOT NULL DEFAULT '{}',
    "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "changedBy" TEXT,
    "rotateDays" INTEGER,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EnvEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EnvVersion" (
    "id" TEXT NOT NULL,
    "entryId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "value" TEXT,
    "storeId" TEXT,
    "reference" TEXT,
    "print" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "retiredAt" TIMESTAMP(3),

    CONSTRAINT "EnvVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EnvTarget" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "config" JSONB NOT NULL,
    "secret" TEXT,
    "secrets" BOOLEAN NOT NULL DEFAULT true,
    "picked" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "takesAll" BOOLEAN NOT NULL DEFAULT true,
    "prune" BOOLEAN NOT NULL DEFAULT true,
    "repositoryId" TEXT,
    "resourceId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'new',
    "error" TEXT,
    "checkedAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "drift" JSONB,
    "busyUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EnvTarget_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EnvBinding" (
    "id" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "entryId" TEXT,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "version" INTEGER,
    "print" TEXT,
    "reference" TEXT,
    "at" TIMESTAMP(3),

    CONSTRAINT "EnvBinding_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EnvDelivery" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "changes" JSONB NOT NULL,
    "detail" JSONB,
    "error" TEXT,
    "actor" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "EnvDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EnvRequest" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "summary" JSONB NOT NULL,
    "payload" TEXT,
    "note" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "requestedById" TEXT,
    "requestedBy" TEXT NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedById" TEXT,
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "error" TEXT,

    CONSTRAINT "EnvRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EnvToken" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "keys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "networks" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "lastUsedAt" TIMESTAMP(3),
    "lastUsedFrom" TEXT,
    "uses" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "EnvToken_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SecretStore_projectId_name_key" ON "SecretStore"("projectId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "AppEnvironment_projectId_key_key" ON "AppEnvironment"("projectId", "key");

-- CreateIndex
CREATE INDEX "EnvEntry_projectId_idx" ON "EnvEntry"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "EnvEntry_environmentId_key_key" ON "EnvEntry"("environmentId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "EnvVersion_entryId_version_key" ON "EnvVersion"("entryId", "version");

-- CreateIndex
CREATE INDEX "EnvTarget_projectId_idx" ON "EnvTarget"("projectId");

-- CreateIndex
CREATE INDEX "EnvTarget_environmentId_idx" ON "EnvTarget"("environmentId");

-- CreateIndex
CREATE INDEX "EnvBinding_entryId_idx" ON "EnvBinding"("entryId");

-- CreateIndex
CREATE UNIQUE INDEX "EnvBinding_targetId_name_key" ON "EnvBinding"("targetId", "name");

-- CreateIndex
CREATE INDEX "EnvDelivery_projectId_startedAt_idx" ON "EnvDelivery"("projectId", "startedAt");

-- CreateIndex
CREATE INDEX "EnvDelivery_targetId_startedAt_idx" ON "EnvDelivery"("targetId", "startedAt");

-- CreateIndex
CREATE INDEX "EnvRequest_projectId_status_idx" ON "EnvRequest"("projectId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "EnvToken_tokenHash_key" ON "EnvToken"("tokenHash");

-- CreateIndex
CREATE INDEX "EnvToken_projectId_idx" ON "EnvToken"("projectId");

-- AddForeignKey
ALTER TABLE "SecretStore" ADD CONSTRAINT "SecretStore_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SecretStore" ADD CONSTRAINT "SecretStore_credentialId_fkey" FOREIGN KEY ("credentialId") REFERENCES "Credential"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AppEnvironment" ADD CONSTRAINT "AppEnvironment_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AppEnvironment" ADD CONSTRAINT "AppEnvironment_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "SecretStore"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnvEntry" ADD CONSTRAINT "EnvEntry_environmentId_fkey" FOREIGN KEY ("environmentId") REFERENCES "AppEnvironment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnvVersion" ADD CONSTRAINT "EnvVersion_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "EnvEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnvVersion" ADD CONSTRAINT "EnvVersion_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "SecretStore"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnvTarget" ADD CONSTRAINT "EnvTarget_environmentId_fkey" FOREIGN KEY ("environmentId") REFERENCES "AppEnvironment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnvTarget" ADD CONSTRAINT "EnvTarget_repositoryId_fkey" FOREIGN KEY ("repositoryId") REFERENCES "CodeRepository"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnvTarget" ADD CONSTRAINT "EnvTarget_resourceId_fkey" FOREIGN KEY ("resourceId") REFERENCES "Resource"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnvBinding" ADD CONSTRAINT "EnvBinding_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "EnvTarget"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnvBinding" ADD CONSTRAINT "EnvBinding_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "EnvEntry"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnvDelivery" ADD CONSTRAINT "EnvDelivery_environmentId_fkey" FOREIGN KEY ("environmentId") REFERENCES "AppEnvironment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnvDelivery" ADD CONSTRAINT "EnvDelivery_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "EnvTarget"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnvRequest" ADD CONSTRAINT "EnvRequest_environmentId_fkey" FOREIGN KEY ("environmentId") REFERENCES "AppEnvironment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnvToken" ADD CONSTRAINT "EnvToken_environmentId_fkey" FOREIGN KEY ("environmentId") REFERENCES "AppEnvironment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

