-- Backup targets keep their own secrets (an SFTP key, an encryption passphrase), and each run records every target it was delivered to.
ALTER TABLE "BackupTarget" ADD COLUMN "secret" TEXT;

ALTER TABLE "BackupRun" ADD COLUMN "destinations" JSONB;
