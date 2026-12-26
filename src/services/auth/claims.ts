import type { Access, Claims, ClaimOverrides, EditableRole, RoleTemplates } from '@/core/auth/claims';
import { claimsOf, isEditableRole, limited, overridesAgainst, parseClaims, permits, roleClaims } from '@/core/auth/claims';
import type { Permission, Role } from '@/core/auth/roles';
import { ROLES, can } from '@/core/auth/roles';
import { Prisma } from '@prisma/client';
import { prisma } from '@/services/db/client';
import type { ProjectStanding } from './access';
import { projectStanding, projectStandings } from './access';

const TTL = 15_000;
const state = globalThis as unknown as { __wizmoniRoleTemplates?: { at: number; value: RoleTemplates } };

export async function roleTemplates(): Promise<RoleTemplates> {
  const cached = state.__wizmoniRoleTemplates;
  if (cached && Date.now() - cached.at < TTL) return cached.value;
  const rows = await prisma.roleTemplate.findMany();
  const value: RoleTemplates = {};
  for (const row of rows) if (isEditableRole(row.role)) value[row.role] = parseClaims(row.claims);
  state.__wizmoniRoleTemplates = { at: Date.now(), value };
  return value;
}

export function forgetRoleTemplates(): void {
  delete state.__wizmoniRoleTemplates;
}

export interface ClaimedUser {
  id: string;
  role: Role;
  claims?: ClaimOverrides | null;
}

export async function accessFor(user: { role: Role; claims?: ClaimOverrides | null }, role: Role): Promise<Access> {
  return { role, claims: claimsOf(role, await roleTemplates(), user.claims ?? null, user.role) };
}

export async function holdsPermission(user: { role: Role; claims?: ClaimOverrides | null }, permission: Permission): Promise<boolean> {
  if (!can(user.role, permission)) return false;
  if (permission === 'view' || permission === 'operate') return true;
  return permits(await accessFor(user, user.role), 'settings', 'configure');
}

export function accessWithin(user: { role: Role; claims?: ClaimOverrides | null }, standing: ProjectStanding, templates: RoleTemplates): Access {
  const claims = claimsOf(standing.role, templates, user.claims ?? null, user.role);
  return { role: standing.role, claims: standing.role === 'OWNER' ? claims : limited({ ...claims, ...standing.own }, standing.limits) };
}

export async function projectAccess(user: ClaimedUser, projectId: string): Promise<Access | null> {
  const [standing, templates] = await Promise.all([projectStanding(user, projectId), roleTemplates()]);
  return standing ? accessWithin(user, standing, templates) : null;
}

export async function projectAccesses(user: ClaimedUser): Promise<Map<string, Access>> {
  const [standings, templates] = await Promise.all([projectStandings(user), roleTemplates()]);
  return new Map([...standings].map(([projectId, standing]) => [projectId, accessWithin(user, standing, templates)]));
}

export async function claimsWithoutLimits(userId: string, projectId: string): Promise<Claims | null> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true, claims: true } });
  if (!user) return null;
  const [standing, templates] = await Promise.all([projectStanding(user, projectId), roleTemplates()]);
  return standing ? accessWithin({ role: user.role, claims: parseClaims(user.claims) }, { ...standing, limits: {} }, templates).claims : null;
}

export interface ProjectActor {
  id: string;
  role: Role;
  access: Access;
}

export async function projectActor(userId: string, projectId: string): Promise<ProjectActor | null> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true, claims: true, disabled: true } });
  if (!user || user.disabled) return null;
  const access = await projectAccess({ id: user.id, role: user.role, claims: parseClaims(user.claims) }, projectId);
  return access ? { id: user.id, role: access.role, access } : null;
}

export async function templateClaims(): Promise<Record<Role, Claims>> {
  const templates = await roleTemplates();
  return Object.fromEntries(ROLES.map((role) => [role, roleClaims(role, templates)])) as Record<Role, Claims>;
}

export async function saveRoleTemplate(role: EditableRole, claims: Claims, actorId: string | null): Promise<Claims> {
  const value = overridesAgainst(role, {}, claims);
  await prisma.roleTemplate.upsert({ where: { role }, create: { role, claims: value, updatedById: actorId }, update: { claims: value, updatedById: actorId } });
  forgetRoleTemplates();
  return roleClaims(role, { [role]: value });
}

export async function resetRoleTemplate(role: EditableRole): Promise<void> {
  await prisma.roleTemplate.updateMany({ where: { role }, data: { claims: {} } });
  forgetRoleTemplates();
}

export async function saveUserClaims(userId: string, role: Role, wanted: Claims | null): Promise<ClaimOverrides> {
  const overrides = wanted ? overridesAgainst(role, await roleTemplates(), wanted) : {};
  await prisma.user.update({ where: { id: userId }, data: { claims: Object.keys(overrides).length ? overrides : Prisma.DbNull } });
  return overrides;
}
