import type { Access, Claims, ClaimOverrides, EditableRole, RoleTemplates } from '@/core/auth/claims';
import { AREAS, claimsOf, isEditableRole, overridesAgainst, parseClaims, roleClaims } from '@/core/auth/claims';
import type { Role } from '@/core/auth/roles';
import { Prisma } from '@prisma/client';
import { prisma } from '@/services/db/client';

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

export async function accessFor(user: { claims?: ClaimOverrides | null }, role: Role): Promise<Access> {
  return { role, claims: claimsOf(role, await roleTemplates(), user.claims ?? null) };
}

export async function templateClaims(): Promise<Record<Role, Claims>> {
  const templates = await roleTemplates();
  return Object.fromEntries((['OWNER', 'ADMIN', 'DEVELOPER', 'EDITOR', 'SUPPORT', 'VIEWER'] as Role[]).map((role) => [role, roleClaims(role, templates)])) as Record<Role, Claims>;
}

export async function saveRoleTemplate(role: EditableRole, claims: Claims, actorId: string | null): Promise<Claims> {
  const clean = Object.fromEntries(AREAS.map((area) => [area, claims[area]])) as Claims;
  const value = overridesAgainst(role, {}, clean);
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
