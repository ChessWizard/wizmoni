import type { Prisma } from '@prisma/client';
import { PrismaClient } from '@prisma/client';

/** One Prisma client per process, kept on globalThis so dev reloads reuse it. */
const store = globalThis as typeof globalThis & { __wizmoniPrisma?: PrismaClient };

const options: Prisma.PrismaClientOptions = { log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'] };

export const prisma: PrismaClient = store.__wizmoniPrisma ?? new PrismaClient(options);

if (process.env.NODE_ENV !== 'production') store.__wizmoniPrisma = prisma;
