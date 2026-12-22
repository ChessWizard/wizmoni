import type { ProjectRole } from '@/core/auth/access';
import { isProjectRole } from '@/core/auth/access';
import type { ClaimChange, Claims } from '@/core/auth/claims';
import { claimChanges, claimsOf, isArea, isLevel, levelAtLeast, parseClaims, roleClaims } from '@/core/auth/claims';
import type { Role } from '@/core/auth/roles';
import { canAssign, isRole } from '@/core/auth/roles';
import type { AssistantGrant, AssistantGrants } from '@/core/claude/access';
import { ASSISTANT_GRANTS, assistantOf, isAssistantGrant, parseAssistant } from '@/core/claude/access';
import { prisma } from '@/services/db/client';
import { setProjectRole } from './access';
import { assistantTemplates, saveUserAssistant } from './assistant-access';
import { roleTemplates, saveUserClaims } from './claims';

export interface ProjectRoleChange {
  slug: string;
  from: ProjectRole | null;
  to: ProjectRole | null;
}

export interface AccessChange {
  role: { from: Role; to: Role } | null;
  claims: ClaimChange[];
  granted: AssistantGrant[];
  revoked: AssistantGrant[];
  projects: ProjectRoleChange[];
}

export interface PersonBefore {
  claims: Claims;
  assistant: AssistantGrants;
}

export async function personAccess(user: { role: Role; claims: unknown; assistant: unknown }): Promise<PersonBefore> {
  const [templates, assistant] = await Promise.all([roleTemplates(), assistantTemplates()]);
  return { claims: claimsOf(user.role, templates, parseClaims(user.claims)), assistant: assistantOf(user.role, assistant, parseAssistant(user.assistant)) };
}

export async function roleBase(role: Role): Promise<PersonBefore> {
  const [templates, assistant] = await Promise.all([roleTemplates(), assistantTemplates()]);
  return { claims: roleClaims(role, templates), assistant: assistantOf(role, assistant, null) };
}

export async function projectChanges(actor: Role, userId: string, wanted: readonly { slug: string; role: ProjectRole | null }[]): Promise<{ changes: (ProjectRoleChange & { id: string })[]; refused: boolean }> {
  if (!wanted.length) return { changes: [], refused: false };
  const projects = await prisma.project.findMany({ where: { slug: { in: wanted.map((item) => item.slug) } }, select: { id: true, slug: true, members: { where: { userId }, select: { role: true } } } });
  const bySlug = new Map(projects.map((project) => [project.slug, project]));
  const changes = wanted.flatMap((item) => {
    const project = bySlug.get(item.slug);
    if (!project) return [];
    const stored = project.members[0]?.role;
    const from = isProjectRole(stored) ? stored : null;
    return from === item.role ? [] : [{ id: project.id, slug: project.slug, from, to: item.role }];
  });
  const above = (role: ProjectRole | null) => role !== null && role !== 'NONE' && !canAssign(actor, role);
  return { changes, refused: changes.some((change) => above(change.from) || above(change.to)) };
}

export async function savePersonAccess(input: {
  target: { id: string; role: Role; claims: unknown; assistant: unknown };
  role: Role;
  claims: Claims | null;
  assistant: AssistantGrants | null | undefined;
  projects: readonly (ProjectRoleChange & { id: string })[];
  actorId: string;
}): Promise<AccessChange> {
  const { target, role } = input;
  const before = await personAccess(target);
  if (role !== target.role) await prisma.user.update({ where: { id: target.id }, data: { role } });
  await saveUserClaims(target.id, role, input.claims);
  if (input.assistant !== undefined) await saveUserAssistant(target.id, role, input.assistant);
  for (const change of input.projects) await setProjectRole(change.id, target.id, change.to, input.actorId);
  const stored = await prisma.user.findUniqueOrThrow({ where: { id: target.id }, select: { role: true, claims: true, assistant: true } });
  const after = await personAccess(stored);
  return {
    role: role === target.role ? null : { from: target.role, to: role },
    claims: claimChanges(before.claims, after.claims),
    granted: ASSISTANT_GRANTS.filter((grant) => after.assistant[grant] && !before.assistant[grant]),
    revoked: ASSISTANT_GRANTS.filter((grant) => !after.assistant[grant] && before.assistant[grant]),
    projects: input.projects.map(({ slug, from, to }) => ({ slug, from, to })),
  };
}

export const PERSON_EVENTS = ['claims.user', 'user.role', 'user.created', 'user.joined', 'user.disabled', 'user.enabled', 'user.password.reset', 'user.invited'] as const;
export type PersonEventKind = (typeof PERSON_EVENTS)[number];

export interface PersonEvent {
  id: string;
  kind: PersonEventKind;
  at: number;
  by: string | null;
  change: AccessChange | null;
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function changeOf(detail: Record<string, unknown>): AccessChange | null {
  const from = typeof detail.from === 'string' && isRole(detail.from) ? detail.from : null;
  const to = typeof detail.to === 'string' && isRole(detail.to) ? detail.to : null;
  const claims = list(detail.changes).flatMap((entry) => {
    const item = entry as { area?: unknown; from?: unknown; to?: unknown } | null;
    if (!item || !isArea(item.area) || !isLevel(item.from) || !isLevel(item.to)) return [];
    return [{ area: item.area, from: item.from, to: item.to, raised: levelAtLeast(item.to, item.from) }];
  });
  const projects = list(detail.projects).flatMap((entry) => {
    const item = entry as { slug?: unknown; from?: unknown; to?: unknown } | null;
    if (!item || typeof item.slug !== 'string' || !('from' in item) || !('to' in item)) return [];
    return [{ slug: item.slug, from: isProjectRole(item.from) ? item.from : null, to: isProjectRole(item.to) ? item.to : null }];
  });
  const change: AccessChange = {
    role: from && to && from !== to ? { from, to } : null,
    claims,
    granted: list(detail.granted).filter(isAssistantGrant),
    revoked: list(detail.revoked).filter(isAssistantGrant),
    projects,
  };
  return change.role || claims.length || change.granted.length || change.revoked.length || projects.length ? change : null;
}

export async function personHistory(userId: string, take = 12): Promise<PersonEvent[]> {
  const person = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
  if (!person) return [];
  const rows = await prisma.auditEvent.findMany({ where: { kind: { in: [...PERSON_EVENTS] }, detail: { path: ['email'], equals: person.email } }, orderBy: { at: 'desc' }, take });
  const actors = await prisma.user.findMany({ where: { id: { in: rows.flatMap((row) => (row.userId ? [row.userId] : [])) } }, select: { id: true, name: true, email: true } });
  const nameOf = new Map(actors.map((actor) => [actor.id, actor.name || actor.email]));
  return rows.map((row) => ({ id: row.id, kind: row.kind as PersonEventKind, at: row.at.getTime(), by: row.userId ? (nameOf.get(row.userId) ?? null) : null, change: changeOf((row.detail ?? {}) as Record<string, unknown>) }));
}
