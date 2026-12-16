-- CreateTable
CREATE TABLE "StatusSloDay" (
    "sloId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "good" DOUBLE PRECISION NOT NULL,
    "total" DOUBLE PRECISION NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StatusSloDay_pkey" PRIMARY KEY ("sloId","day")
);
