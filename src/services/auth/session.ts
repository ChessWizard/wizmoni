import { createHmac, randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { cache } from 'react';
import type { ClaimOverrides } from '@/core/auth/claims';
import { parseClaims } from '@/core/auth/claims';
import type { Role } from '@/core/auth/roles';
import { prisma } from '@/services/db/client';
import { serverSecret } from './secret';
import { actingUser } from './acting';

const COOKIE = 'wizmoni_session';
const DAYS = 14;

function sign(token: string): string {
  return createHmac('sha256', serverSecret()).update(token).digest('base64url');
}

export interface SignedInUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  locale: string | null;
  claims?: ClaimOverrides | null;
}

export async function createSession(userId: string, userAgent?: string): Promise<void> {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + DAYS * 86_400_000);
  await prisma.session.create({ data: { userId, tokenHash: sign(token), expiresAt, userAgent } });
  await prisma.user.update({ where: { id: userId }, data: { lastLoginAt: new Date() } });
  const jar = await cookies();
  jar.set(COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.WIZMONI_SECURE_COOKIES === 'true',
    path: '/',
    expires: expiresAt,
  });
}

export async function destroySession(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) await prisma.session.deleteMany({ where: { tokenHash: sign(token) } });
  jar.delete(COOKIE);
}

/** The signed-in user, or null. Cached per request: several components ask the same question. */
export const currentUser = cache(async (): Promise<SignedInUser | null> => {
  const acting = actingUser();
  if (acting) return acting;
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (!token) return null;
  const session = await prisma.session.findUnique({ where: { tokenHash: sign(token) }, include: { user: true } });
  if (!session) return null;
  if (session.expiresAt < new Date() || session.user.disabled) {
    await prisma.session.deleteMany({ where: { id: session.id } });
    return null;
  }
  return {
    id: session.user.id,
    email: session.user.email,
    name: session.user.name,
    role: session.user.role,
    locale: session.user.locale,
    claims: parseClaims(session.user.claims),
  };
});
