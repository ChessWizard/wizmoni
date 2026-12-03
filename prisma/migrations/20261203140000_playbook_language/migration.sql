-- A playbook per rule, resource and language: analyses can be written in English or Turkish.
-- Every playbook stored so far was written in English.
ALTER TABLE "Playbook" ADD COLUMN "language" TEXT NOT NULL DEFAULT 'en';

DROP INDEX "Playbook_projectId_signature_key";

CREATE UNIQUE INDEX "Playbook_projectId_signature_language_key" ON "Playbook"("projectId", "signature", "language");
