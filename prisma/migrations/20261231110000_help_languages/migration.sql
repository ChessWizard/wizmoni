-- AlterTable
ALTER TABLE "HelpCenter" ADD COLUMN     "languages" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "texts" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "HelpSection" ADD COLUMN     "texts" JSONB NOT NULL DEFAULT '{}';

-- CreateTable
CREATE TABLE "HelpPageTranslation" (
    "id" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT,
    "body" TEXT NOT NULL DEFAULT '',
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "published" JSONB,
    "publishedAt" TIMESTAMP(3),
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HelpPageTranslation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "HelpPageTranslation_pageId_language_key" ON "HelpPageTranslation"("pageId", "language");

-- AddForeignKey
ALTER TABLE "HelpPageTranslation" ADD CONSTRAINT "HelpPageTranslation_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "HelpPage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

