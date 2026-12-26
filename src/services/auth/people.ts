import type { ProjectRole } from '@/core/auth/access';
import { isProjectRole } from '@/core/auth/access';
import type { ClaimChange, ClaimOverrides, Claims, FeatureChange } from '@/core/auth/claims';
import { claimChanges, claimsOf, featureChanges, givesTooMuch, isArea, isLevel, levelAtLeast, overridesAgainst, overridesOn, parseClaims, roleClaims } from '@/core/auth/claims';
import { isFeature } from '@/core/auth/features';
import type { Role } from '@/core/auth/roles';
import { canAssign, isRole } from '@/core/auth/roles';
import type { AssistantGrant, AssistantGrants } from '@/core/claude/access';
import { ASSISTANT_GRANTS, assistantOf, isAssistantGrant, parseAssistant } from '@/core/claude/access';
import { prisma } from '@/services/db/client';
import { saveMemberClaims, setProjectRole } from './access';
import { assistantTemplates, saveUserAssistant } from './assistant-access';
import { roleTemplates, saveUserClaims } from './claims';

export interface ProjectRoleChange {
  slug: string;
  from: ProjectRole | null;
  to: ProjectRole | null;
  exceptions: { from: number; to: number } | null;
}

export interface ProjectWish {
  slug: string;
  role: ProjectRole | null;
  claims: ClaimOverrides;
}

interface PlannedChange extends ProjectRoleChange {
  id: string;
  claims: ClaimOverrides;
}

export interface AccessChange {
  role: { from: Role; to: Role } | null;
  claims: ClaimChange[];
  features: FeatureChange[];
  allProjects: boolean | null;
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

function sameOverrides(a: ClaimOverrides, b: ClaimOverrides): boolean {
  const keys = Object.keys({ ...a, ...b }) as (keyof ClaimOverrides)[];
  return keys.every((key) => a[key] === b[key]);
}

export async function projectChanges(input: {
  actor: { role: Role; claims: Claims };
  target: { id: string; role: Role; claims: unknown };
  role: Role;
  claims: Claims | null;
  wanted: readonly ProjectWish[];
}): Promise<{ changes: PlannedChange[]; refused: 'role' | 'claims' | null }> {
  const { actor, target, role, wanted } = input;
  if (!wanted.length) return { changes: [], refused: null };
  const [projects, templates] = await Promise.all([
    prisma.project.findMany({ where: { slug: { in: wanted.map((item) => item.slug) } }, select: { id: true, slug: true, members: { where: { userId: target.id }, select: { role: true, claims: true } } } }),
    roleTemplates(),
  ]);
  const bySlug = new Map(projects.map((project) => [project.slug, project]));
  const now = parseClaims(target.claims);
  const next = input.claims ? overridesAgainst(role, templates, input.claims) : {};
  const above = (value: ProjectRole | null) => value !== null && value !== 'NONE' && !canAssign(actor.role, value);
  const changes: PlannedChange[] = [];
  let refused: 'role' | 'claims' | null = null;
  for (const item of wanted) {
    const project = bySlug.get(item.slug);
    if (!project) continue;
    const row = project.members[0];
    const from = isProjectRole(row?.role) ? row.role : null;
    const had = parseClaims(row?.claims);
    const base = claimsOf(item.role === null || item.role === 'NONE' ? role : item.role, templates, next, role);
    const wantedClaims = item.role === 'NONE' ? {} : item.claims;
    const asked = sameOverrides(had, wantedClaims) ? had : overridesOn(base, { ...base, ...wantedClaims });
    const to = item.role === null && Object.keys(asked).length && isProjectRole(role) ? role : item.role;
    const moved = !sameOverrides(had, asked);
    if (from === to && !moved) continue;
    if (above(from) || above(to)) refused = 'role';
    if (moved && to !== 'NONE') {
      const before = claimsOf(from && from !== 'NONE' ? from : target.role, templates, now, target.role);
      if (givesTooMuch(actor.claims, { ...base, ...asked }, [base, { ...before, ...had }])) refused ??= 'claims';
    }
    changes.push({ id: project.id, slug: project.slug, from, to, claims: asked, exceptions: moved ? { from: Object.keys(had).length, to: Object.keys(asked).length } : null });
  }
  return { changes, refused };
}

export async function applyProjectChanges(userId: string, changes: readonly PlannedChange[], by: string): Promise<void> {
  for (const change of changes) {
    if (change.from !== change.to) await setProjectRole(change.id, userId, change.to, by);
    if (change.exceptions && change.to !== null) await saveMemberClaims(change.id, userId, change.claims);
  }
}

export async function savePersonAccess(input: {
  target: { id: string; role: Role; claims: unknown; assistant: unknown; allProjects: boolean };
  role: Role;
  claims: Claims | null;
  assistant: AssistantGrants | null | undefined;
  allProjects: boolean;
  projects: readonly PlannedChange[];
  by: string;
}): Promise<AccessChange> {
  const { target, role, allProjects } = input;
  const before = await personAccess(target);
  if (role !== target.role || allProjects !== target.allProjects) await prisma.user.update({ where: { id: target.id }, data: { role, allProjects } });
  await saveUserClaims(target.id, role, input.claims);
  if (input.assistant !== undefined) await saveUserAssistant(target.id, role, input.assistant);
  await applyProjectChanges(target.id, input.projects, input.by);
  const stored = await prisma.user.findUniqueOrThrow({ where: { id: target.id }, select: { role: true, claims: true, assistant: true } });
  const after = await personAccess(stored);
  return {
    role: role === target.role ? null : { from: target.role, to: role },
    claims: claimChanges(before.claims, after.claims),
    features: featureChanges(before.claims, after.claims),
    allProjects: allProjects === target.allProjects ? null : allProjects,
    granted: ASSISTANT_GRANTS.filter((grant) => after.assistant[grant] && !before.assistant[grant]),
    revoked: ASSISTANT_GRANTS.filter((grant) => !after.assistant[grant] && before.assistant[grant]),
    projects: input.projects.map(({ slug, from, to, exceptions }) => ({ slug, from, to, exceptions })),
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
  const features = list(detail.features).flatMap((entry) => {
    const item = entry as { feature?: unknown; open?: unknown } | null;
    return item && isFeature(item.feature) && typeof item.open === 'boolean' ? [{ feature: item.feature, open: item.open }] : [];
  });
  const projects = list(detail.projects).flatMap((entry) => {
    const item = entry as { slug?: unknown; from?: unknown; to?: unknown; exceptions?: unknown } | null;
    if (!item || typeof item.slug !== 'string' || !('from' in item) || !('to' in item)) return [];
    const counts = item.exceptions as { from?: unknown; to?: unknown } | null | undefined;
    const exceptions = counts && typeof counts.from === 'number' && typeof counts.to === 'number' ? { from: counts.from, to: counts.to } : null;
    return [{ slug: item.slug, from: isProjectRole(item.from) ? item.from : null, to: isProjectRole(item.to) ? item.to : null, exceptions }];
  });
  const change: AccessChange = {
    role: from && to && from !== to ? { from, to } : null,
    claims,
    features,
    allProjects: typeof detail.allProjects === 'boolean' ? detail.allProjects : null,
    granted: list(detail.granted).filter(isAssistantGrant),
    revoked: list(detail.revoked).filter(isAssistantGrant),
    projects,
  };
  return change.role || claims.length || features.length || change.allProjects !== null || change.granted.length || change.revoked.length || projects.length ? change : null;
}

export async function personHistory(userId: string, take = 12): Promise<PersonEvent[]> {
  const person = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
  if (!person) return [];
  const rows = await prisma.auditEvent.findMany({ where: { kind: { in: [...PERSON_EVENTS] }, detail: { path: ['email'], equals: person.email } }, orderBy: { at: 'desc' }, take });
  const actors = await prisma.user.findMany({ where: { id: { in: rows.flatMap((row) => (row.userId ? [row.userId] : [])) } }, select: { id: true, name: true, email: true } });
  const nameOf = new Map(actors.map((actor) => [actor.id, actor.name || actor.email]));
  return rows.map((row) => ({ id: row.id, kind: row.kind as PersonEventKind, at: row.at.getTime(), by: row.userId ? (nameOf.get(row.userId) ?? null) : null, change: changeOf((row.detail ?? {}) as Record<string, unknown>) }));
}
