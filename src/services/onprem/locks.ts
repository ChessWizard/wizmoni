import type { Prisma } from '@prisma/client';

export async function lockInstallation(tx: Prisma.TransactionClient, id: string): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "Installation" WHERE "id" = ${id} FOR UPDATE`;
}

export async function lockProduct(tx: Prisma.TransactionClient, id: string): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "Product" WHERE "id" = ${id} FOR UPDATE`;
}
