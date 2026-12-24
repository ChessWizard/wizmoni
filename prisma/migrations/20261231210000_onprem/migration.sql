-- CreateTable
CREATE TABLE "Product" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "plans" JSONB NOT NULL DEFAULT '[]',
    "supportedLines" INTEGER NOT NULL DEFAULT 3,
    "registry" JSONB NOT NULL DEFAULT '{}',
    "registrySecret" TEXT,
    "credentialId" TEXT,
    "publishHash" TEXT,
    "publishPrefix" TEXT,
    "publishUsedAt" TIMESTAMP(3),
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Product_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductKey" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "kid" TEXT NOT NULL,
    "publicKey" TEXT NOT NULL,
    "secret" TEXT,
    "storeId" TEXT,
    "reference" TEXT,
    "place" TEXT NOT NULL DEFAULT '',
    "state" TEXT NOT NULL DEFAULT 'active',
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "activatedAt" TIMESTAMP(3),
    "retiredAt" TIMESTAMP(3),

    CONSTRAINT "ProductKey_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductRelease" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'draft',
    "releasedAt" TIMESTAMP(3) NOT NULL,
    "minFrom" TEXT,
    "requiredStop" BOOLEAN NOT NULL DEFAULT false,
    "reversible" BOOLEAN NOT NULL DEFAULT true,
    "downtimeMin" INTEGER,
    "deadline" TIMESTAMP(3),
    "notes" JSONB NOT NULL DEFAULT '{}',
    "content" JSONB NOT NULL DEFAULT '{}',
    "manifest" TEXT,
    "signature" TEXT,
    "keyId" TEXT,
    "source" TEXT NOT NULL DEFAULT 'form',
    "pilotAt" TIMESTAMP(3),
    "stableAt" TIMESTAMP(3),
    "withdrawnAt" TIMESTAMP(3),
    "withdrawnFor" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductRelease_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReleaseBundle" (
    "releaseId" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "size" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,

    CONSTRAINT "ReleaseBundle_pkey" PRIMARY KEY ("releaseId")
);

-- CreateTable
CREATE TABLE "Installation" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "customer" TEXT NOT NULL,
    "contacts" JSONB NOT NULL DEFAULT '[]',
    "language" TEXT NOT NULL DEFAULT 'en',
    "access" TEXT NOT NULL DEFAULT 'connected',
    "mode" TEXT NOT NULL DEFAULT 'customer',
    "channel" TEXT NOT NULL DEFAULT 'stable',
    "autoMail" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT NOT NULL DEFAULT '',
    "version" TEXT,
    "versionAt" TIMESTAMP(3),
    "versionFrom" TEXT,
    "silentAt" TIMESTAMP(3),
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Installation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InstallationServer" (
    "id" TEXT NOT NULL,
    "installationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT '',
    "position" INTEGER NOT NULL DEFAULT 0,
    "codeHash" TEXT,
    "codeExpiresAt" TIMESTAMP(3),
    "tokenHash" TEXT,
    "prefix" TEXT,
    "connectedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "machine" TEXT,
    "machineBefore" TEXT,
    "machineAt" TIMESTAMP(3),
    "version" TEXT,
    "licence" TEXT,
    "managed" BOOLEAN NOT NULL DEFAULT false,
    "facts" JSONB NOT NULL DEFAULT '{}',
    "lastSeenAt" TIMESTAMP(3),
    "lastSeenFrom" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InstallationServer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Licence" (
    "id" TEXT NOT NULL,
    "installationId" TEXT NOT NULL,
    "serial" TEXT NOT NULL,
    "plan" TEXT NOT NULL,
    "planName" TEXT NOT NULL,
    "contract" TEXT NOT NULL DEFAULT '',
    "servers" INTEGER,
    "machines" JSONB NOT NULL DEFAULT '[]',
    "limits" JSONB NOT NULL DEFAULT '[]',
    "features" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "startsAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "updatesUntil" TIMESTAMP(3),
    "token" TEXT NOT NULL,
    "keyId" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'active',
    "reason" TEXT,
    "told" JSONB NOT NULL DEFAULT '{}',
    "deliveredAt" TIMESTAMP(3),
    "installedAt" TIMESTAMP(3),
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "Licence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Upgrade" (
    "id" TEXT NOT NULL,
    "installationId" TEXT NOT NULL,
    "releaseId" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'upgrade',
    "mode" TEXT NOT NULL,
    "fromVersion" TEXT,
    "toVersion" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "approvalHash" TEXT,
    "askedAt" TIMESTAMP(3),
    "approvedBy" TEXT,
    "approvedAt" TIMESTAMP(3),
    "note" TEXT NOT NULL DEFAULT '',
    "error" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "touchedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "Upgrade_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UpgradeServer" (
    "id" TEXT NOT NULL,
    "upgradeId" TEXT NOT NULL,
    "serverId" TEXT,
    "name" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "state" TEXT NOT NULL DEFAULT 'waiting',
    "steps" JSONB NOT NULL DEFAULT '[]',
    "error" TEXT,
    "startedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "UpgradeServer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerMail" (
    "id" TEXT NOT NULL,
    "installationId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "about" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "recipients" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "error" TEXT,
    "sentBy" TEXT,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CustomerMail_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Product_slug_key" ON "Product"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "Product_publishHash_key" ON "Product"("publishHash");

-- CreateIndex
CREATE UNIQUE INDEX "ProductKey_productId_kid_key" ON "ProductKey"("productId", "kid");

-- CreateIndex
CREATE UNIQUE INDEX "ProductRelease_productId_version_key" ON "ProductRelease"("productId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "Installation_projectId_key" ON "Installation"("projectId");

-- CreateIndex
CREATE INDEX "Installation_productId_idx" ON "Installation"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "InstallationServer_codeHash_key" ON "InstallationServer"("codeHash");

-- CreateIndex
CREATE UNIQUE INDEX "InstallationServer_tokenHash_key" ON "InstallationServer"("tokenHash");

-- CreateIndex
CREATE INDEX "InstallationServer_installationId_position_idx" ON "InstallationServer"("installationId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "Licence_serial_key" ON "Licence"("serial");

-- CreateIndex
CREATE INDEX "Licence_installationId_state_idx" ON "Licence"("installationId", "state");

-- CreateIndex
CREATE UNIQUE INDEX "Upgrade_approvalHash_key" ON "Upgrade"("approvalHash");

-- CreateIndex
CREATE INDEX "Upgrade_installationId_createdAt_idx" ON "Upgrade"("installationId", "createdAt");

-- CreateIndex
CREATE INDEX "Upgrade_state_idx" ON "Upgrade"("state");

-- CreateIndex
CREATE UNIQUE INDEX "UpgradeServer_upgradeId_serverId_key" ON "UpgradeServer"("upgradeId", "serverId");

-- CreateIndex
CREATE INDEX "CustomerMail_installationId_sentAt_idx" ON "CustomerMail"("installationId", "sentAt");

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_credentialId_fkey" FOREIGN KEY ("credentialId") REFERENCES "Credential"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductKey" ADD CONSTRAINT "ProductKey_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductKey" ADD CONSTRAINT "ProductKey_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "SecretStore"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductRelease" ADD CONSTRAINT "ProductRelease_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReleaseBundle" ADD CONSTRAINT "ReleaseBundle_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "ProductRelease"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Installation" ADD CONSTRAINT "Installation_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Installation" ADD CONSTRAINT "Installation_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InstallationServer" ADD CONSTRAINT "InstallationServer_installationId_fkey" FOREIGN KEY ("installationId") REFERENCES "Installation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Licence" ADD CONSTRAINT "Licence_installationId_fkey" FOREIGN KEY ("installationId") REFERENCES "Installation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Upgrade" ADD CONSTRAINT "Upgrade_installationId_fkey" FOREIGN KEY ("installationId") REFERENCES "Installation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Upgrade" ADD CONSTRAINT "Upgrade_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "ProductRelease"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UpgradeServer" ADD CONSTRAINT "UpgradeServer_upgradeId_fkey" FOREIGN KEY ("upgradeId") REFERENCES "Upgrade"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UpgradeServer" ADD CONSTRAINT "UpgradeServer_serverId_fkey" FOREIGN KEY ("serverId") REFERENCES "InstallationServer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerMail" ADD CONSTRAINT "CustomerMail_installationId_fkey" FOREIGN KEY ("installationId") REFERENCES "Installation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

