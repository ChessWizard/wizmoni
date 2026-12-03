'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { passwordProblem } from '@/core/auth/roles';
import { prisma } from '@/services/db/client';
import { audit } from '@/services/audit/log';
import { needsFirstOwner } from '@/services/auth/bootstrap';
import { hashPassword, verifyPassword } from '@/services/auth/password';
import { createSession, destroySession } from '@/services/auth/session';

export type AuthResult = { error: string } | undefined;

const credentials = z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1) });

export async function signIn(input: { email: string; password: string }): Promise<AuthResult> {
  const parsed = credentials.safeParse(input);
  if (!parsed.success) return { error: 'auth.error.invalid' };
  const user = await prisma.user.findUnique({ where: { email: parsed.data.email } });
  if (!user || user.disabled || !(await verifyPassword(parsed.data.password, user.passwordHash))) {
    return { error: 'auth.error.invalid' };
  }
  const agent = (await headers()).get('user-agent') ?? undefined;
  await createSession(user.id, agent);
  await audit('auth.signed_in', { email: user.email }, { userId: user.id });
  redirect('/');
}

const firstOwner = z.object({
  name: z.string().trim().min(1).max(80),
  email: z.string().trim().toLowerCase().email(),
  password: z.string(),
});

/** Only while no user exists: the person opening a fresh install becomes its owner. */
export async function createFirstOwner(input: { name: string; email: string; password: string }): Promise<AuthResult> {
  if (!(await needsFirstOwner())) return { error: 'auth.error.exists' };
  const parsed = firstOwner.safeParse(input);
  if (!parsed.success) return { error: 'auth.error.fields' };
  if (passwordProblem(parsed.data.password)) return { error: 'auth.error.short' };
  const user = await prisma.user.create({
    data: { name: parsed.data.name, email: parsed.data.email, passwordHash: await hashPassword(parsed.data.password), role: 'OWNER' },
  });
  await createSession(user.id, (await headers()).get('user-agent') ?? undefined);
  await audit('auth.owner_created', { email: user.email }, { userId: user.id });
  redirect('/');
}

export async function signOut(): Promise<void> {
  await destroySession();
  redirect('/login');
}
