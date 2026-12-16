ALTER TABLE "SecurityItem" ADD COLUMN "alerts" JSONB;

CREATE TABLE "Certificate" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "resourceId" TEXT,
    "address" TEXT,
    "role" TEXT,
    "fingerprint" TEXT,
    "facts" JSONB NOT NULL DEFAULT '{}',
    "material" TEXT,
    "hasKey" BOOLEAN NOT NULL DEFAULT false,
    "usage" JSONB NOT NULL DEFAULT '[]',
    "lastCheck" JSONB,
    "checkedAt" TIMESTAMP(3),
    "notAfter" TIMESTAMP(3),
    "alerts" JSONB,
    "renewal" JSONB,
    "history" JSONB NOT NULL DEFAULT '[]',
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Certificate_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Certificate_projectId_key_key" ON "Certificate"("projectId", "key");

CREATE INDEX "Certificate_projectId_source_idx" ON "Certificate"("projectId", "source");

CREATE INDEX "Certificate_resourceId_idx" ON "Certificate"("resourceId");

ALTER TABLE "Certificate" ADD CONSTRAINT "Certificate_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Certificate" ADD CONSTRAINT "Certificate_resourceId_fkey" FOREIGN KEY ("resourceId") REFERENCES "Resource"("id") ON DELETE CASCADE ON UPDATE CASCADE;
