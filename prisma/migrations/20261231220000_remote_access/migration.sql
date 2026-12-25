-- CreateTable
CREATE TABLE "RemoteLink" (
    "id" TEXT NOT NULL,
    "serverId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "agentKey" TEXT NOT NULL,
    "bridgeKey" TEXT NOT NULL,
    "bridgeSecret" TEXT NOT NULL,
    "state" JSONB NOT NULL DEFAULT '{}',
    "address" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "confirmedBy" TEXT,
    "connectedAt" TIMESTAMP(3),
    "lastSeenAt" TIMESTAMP(3),
    "awayAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "endedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RemoteLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RemoteLink_serverId_key" ON "RemoteLink"("serverId");

-- CreateIndex
CREATE UNIQUE INDEX "RemoteLink_key_key" ON "RemoteLink"("key");

-- AddForeignKey
ALTER TABLE "RemoteLink" ADD CONSTRAINT "RemoteLink_serverId_fkey" FOREIGN KEY ("serverId") REFERENCES "InstallationServer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
