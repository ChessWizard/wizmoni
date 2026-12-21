CREATE TABLE "HelpDomain" (
    "id" TEXT NOT NULL,
    "centerId" TEXT NOT NULL,
    "host" TEXT NOT NULL,
    "language" TEXT,
    "primary" BOOLEAN NOT NULL DEFAULT false,
    "verifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HelpDomain_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "HelpDomain_host_key" ON "HelpDomain"("host");

CREATE INDEX "HelpDomain_centerId_idx" ON "HelpDomain"("centerId");

ALTER TABLE "HelpDomain" ADD CONSTRAINT "HelpDomain_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "HelpCenter"("id") ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "HelpDomain" ("id", "centerId", "host", "language", "primary", "verifiedAt", "createdAt")
SELECT 'hd' || substr(md5("id" || ':help-domain'), 1, 23), "id", lower("domain"), NULL, true, "updatedAt", "updatedAt"
FROM "HelpCenter"
WHERE "domain" IS NOT NULL AND "domain" <> '';

DROP INDEX "HelpCenter_domain_key";

DROP INDEX "HelpCenter_projectId_key";

ALTER TABLE "HelpCenter" DROP COLUMN "domain",
ADD COLUMN     "purpose" TEXT,
ADD COLUMN     "position" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "routing" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "glossary" JSONB NOT NULL DEFAULT '{}';

CREATE INDEX "HelpCenter_projectId_position_idx" ON "HelpCenter"("projectId", "position");

ALTER TABLE "HelpPage" ADD COLUMN     "path" TEXT;

CREATE UNIQUE INDEX "HelpPage_centerId_path_key" ON "HelpPage"("centerId", "path");

ALTER TABLE "HelpPageTranslation" ADD COLUMN     "path" TEXT,
ADD COLUMN     "sourceHash" TEXT;
