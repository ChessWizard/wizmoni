-- CreateTable
CREATE TABLE "HelpCenter" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "language" TEXT NOT NULL DEFAULT 'tr',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "noindex" BOOLEAN NOT NULL DEFAULT false,
    "domain" TEXT,
    "accent" TEXT,
    "config" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HelpCenter_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HelpSection" (
    "id" TEXT NOT NULL,
    "centerId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "icon" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HelpSection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HelpPage" (
    "id" TEXT NOT NULL,
    "centerId" TEXT NOT NULL,
    "sectionId" TEXT,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'guide',
    "body" TEXT NOT NULL DEFAULT '',
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "position" INTEGER NOT NULL DEFAULT 0,
    "published" JSONB,
    "publishedAt" TIMESTAMP(3),
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HelpPage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "HelpCenter_projectId_key" ON "HelpCenter"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "HelpCenter_slug_key" ON "HelpCenter"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "HelpCenter_domain_key" ON "HelpCenter"("domain");

-- CreateIndex
CREATE INDEX "HelpSection_centerId_position_idx" ON "HelpSection"("centerId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "HelpSection_centerId_slug_key" ON "HelpSection"("centerId", "slug");

-- CreateIndex
CREATE INDEX "HelpPage_sectionId_position_idx" ON "HelpPage"("sectionId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "HelpPage_centerId_slug_key" ON "HelpPage"("centerId", "slug");

-- AddForeignKey
ALTER TABLE "HelpCenter" ADD CONSTRAINT "HelpCenter_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HelpSection" ADD CONSTRAINT "HelpSection_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "HelpCenter"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HelpPage" ADD CONSTRAINT "HelpPage_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "HelpCenter"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HelpPage" ADD CONSTRAINT "HelpPage_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "HelpSection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

