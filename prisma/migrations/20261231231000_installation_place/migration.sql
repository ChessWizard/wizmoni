-- AlterTable
ALTER TABLE "Installation" ADD COLUMN     "place" JSONB;

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "services" TEXT[] DEFAULT ARRAY[]::TEXT[];
