import { prisma } from '@/services/db/client';
import { hashPassword } from './password';

/**
 * The first owner. With OWNER_EMAIL and OWNER_PASSWORD set it is created on first boot;
 * without them the sign-in screen offers to create it once, while no user exists.
 */
export async function ensureOwner(): Promise<void> {
  const email = process.env.OWNER_EMAIL?.trim().toLowerCase();
  const password = process.env.OWNER_PASSWORD;
  if (!email || !password) return;
  const count = await prisma.user.count();
  if (count > 0) return;
  await prisma.user.create({
    data: {
      email,
      name: process.env.OWNER_NAME?.trim() || email.split('@')[0],
      passwordHash: await hashPassword(password),
      role: 'OWNER',
    },
  });
}

export async function needsFirstOwner(): Promise<boolean> {
  return (await prisma.user.count()) === 0;
}
