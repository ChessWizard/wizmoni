-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "folder" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "script" TEXT NOT NULL DEFAULT 'onprem.sh';
