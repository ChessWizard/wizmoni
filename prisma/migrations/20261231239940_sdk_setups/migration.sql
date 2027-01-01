CREATE TABLE "SdkSetup" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "product" TEXT NOT NULL,
    "part" TEXT NOT NULL,
    "subjectKind" TEXT,
    "subjectId" TEXT,
    "version" TEXT,
    "technology" TEXT NOT NULL DEFAULT '',
    "content" JSONB NOT NULL DEFAULT '{}',
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SdkSetup_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SdkSetup_product_part_idx" ON "SdkSetup"("product", "part");
CREATE INDEX "SdkSetup_subjectKind_subjectId_idx" ON "SdkSetup"("subjectKind", "subjectId");

ALTER TABLE "ApiKey" ADD COLUMN "trial" BOOLEAN NOT NULL DEFAULT false;
