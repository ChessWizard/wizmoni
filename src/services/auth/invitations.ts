import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Invitation, Prisma, User } from '@prisma/client';
import { z } from 'zod';
import type { ProjectRole } from '@/core/auth/access';
import { PROJECT_ROLES } from '@/core/auth/access';
import type { Role } from '@/core/auth/roles';
import { PASSWORD_MIN } from '@/core/auth/roles';
import { prisma } from '@/services/db/client';
import { hashPassword } from './password';
import { serverSecret } from './secret';

/**
 * Invitations: a one-time link that lets someone set up their own account with the role it
 * names. wizmoni keeps only the token's HMAC, so a database copy cannot be turned into a
 * working link. A link works once, runs out after a week, and can be withdrawn; a new one
 * for the same address replaces the old.
 */
export const INVITATION_DAYS = 7;

function digest(token: string): string {
  return createHmac('sha256', serverSecret()).update(`invite:${token}`).digest('base64url');
}

function sameDigest(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export type InvitationState = 'pending' | 'accepted' | 'revoked' | 'expired';

export function invitationState(invitation: Pick<Invitation, 'acceptedAt' | 'revokedAt' | 'expiresAt'>, now = Date.now()): InvitationState {
  if (invitation.acceptedAt) return 'accepted';
  if (invitation.revokedAt) return 'revoked';
  return invitation.expiresAt.getTime() <= now ? 'expired' : 'pending';
}

const invitedProjects = z.array(z.object({ id: z.string(), role: z.enum(PROJECT_ROLES).exclude(['NONE']) })).catch([]);

export interface InvitedProject {
  id: string;
  role: Exclude<ProjectRole, 'NONE'>;
}

export function projectsOfInvitation(invitation: Pick<Invitation, 'projects'>): InvitedProject[] {
  return invitedProjects.parse(invitation.projects);
}

export async function enterInvited(tx: Prisma.TransactionClient, invitation: Invitation, userId: string): Promise<void> {
  const wanted = projectsOfInvitation(invitation);
  if (!wanted.length) return;
  const [found, by] = await Promise.all([
    tx.project.findMany({ where: { id: { in: wanted.map((item) => item.id) } }, select: { id: true } }),
    invitation.createdById ? tx.user.findUnique({ where: { id: invitation.createdById }, select: { name: true, email: true } }) : null,
  ]);
  const known = new Set(found.map((project) => project.id));
  await tx.projectMember.createMany({ data: wanted.filter((item) => known.has(item.id)).map((item) => ({ projectId: item.id, userId, role: item.role, createdBy: by ? by.name || by.email : null })), skipDuplicates: true });
}

export async function createInvitation(input: { email: string; name?: string | null; role: Role; allProjects?: boolean; projects?: readonly InvitedProject[]; createdById: string }): Promise<{ invitation: Invitation; token: string }> {
  const email = input.email.trim().toLowerCase();
  if (await prisma.user.findUnique({ where: { email } })) throw new Error('invite.error.exists');
  await prisma.invitation.updateMany({ where: { email, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
  const token = randomBytes(32).toString('base64url');
  const invitation = await prisma.invitation.create({
    data: {
      email,
      name: input.name?.trim() || null,
      role: input.role,
      allProjects: input.allProjects ?? false,
      projects: (input.projects ?? []).map(({ id, role }) => ({ id, role })),
      tokenHash: digest(token),
      createdById: input.createdById,
      expiresAt: new Date(Date.now() + INVITATION_DAYS * 86_400_000),
    },
  });
  return { invitation, token };
}

export async function revokeInvitation(id: string): Promise<boolean> {
  const result = await prisma.invitation.updateMany({ where: { id, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
  return result.count > 0;
}

export async function listInvitations(): Promise<Invitation[]> {
  return prisma.invitation.findMany({ orderBy: { createdAt: 'desc' }, take: 50 });
}

/** The invitation behind a link, whatever its state; null when the link was never issued. */
export async function invitationForToken(token: string): Promise<Invitation | null> {
  if (!token || token.length > 200) return null;
  const hash = digest(token);
  const invitation = await prisma.invitation.findUnique({ where: { tokenHash: hash } });
  return invitation && sameDigest(invitation.tokenHash, hash) ? invitation : null;
}

export class InvitationError extends Error {}

/**
 * Turn a link into an account. The claim on the invitation and the new account are one
 * transaction, so two tabs submitting the same link make one account and one error.
 */
export async function acceptInvitation(input: { token: string; name: string; password: string }): Promise<User> {
  const name = input.name.trim();
  if (!name || name.length > 80) throw new InvitationError('invite.error.name');
  if (input.password.length < PASSWORD_MIN) throw new InvitationError('invite.error.password');
  const invitation = await invitationForToken(input.token);
  if (!invitation) throw new InvitationError('invite.error.invalid');
  const state = invitationState(invitation);
  if (state !== 'pending') throw new InvitationError(`invite.error.${state}`);
  const passwordHash = await hashPassword(input.password);
  return prisma.$transaction(async (tx) => {
    const claimed = await tx.invitation.updateMany({ where: { id: invitation.id, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } }, data: { acceptedAt: new Date() } });
    if (claimed.count === 0) throw new InvitationError('invite.error.accepted');
    if (await tx.user.findUnique({ where: { email: invitation.email } })) throw new InvitationError('invite.error.exists');
    const user = await tx.user.create({ data: { email: invitation.email, name, passwordHash, role: invitation.role, allProjects: invitation.allProjects } });
    await enterInvited(tx, invitation, user.id);
    await tx.invitation.update({ where: { id: invitation.id }, data: { userId: user.id } });
    return user;
  });
}
