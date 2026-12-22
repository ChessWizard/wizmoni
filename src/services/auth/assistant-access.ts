import { Prisma } from '@prisma/client';
import type { AssistantGrants, AssistantOverrides } from '@/core/claude/access';
import { ASSISTANT_GRANTS, assistantOf, assistantOverridesAgainst, parseAssistant, roleAssistant } from '@/core/claude/access';
import type { EditableRole } from '@/core/auth/claims';
import { isEditableRole, parseClaims } from '@/core/auth/claims';
import type { Role } from '@/core/auth/roles';
import { ROLES } from '@/core/auth/roles';
import { prisma } from '@/services/db/client';
import { projectRoleOf } from './access';
import { holdsPermission } from './claims';

const TTL = 15_000;
type Templates = Partial<Record<Role, AssistantOverrides>>;
const state = globalThis as unknown as { __wizmoniAssistantTemplates?: { at: number; value: Templates } };

export async function assistantTemplates(): Promise<Templates> {
  const cached = state.__wizmoniAssistantTemplates;
  if (cached && Date.now() - cached.at < TTL) return cached.value;
  const rows = await prisma.roleTemplate.findMany({ select: { role: true, assistant: true } });
  const value: Templates = {};
  for (const row of rows) if (isEditableRole(row.role) && row.assistant) value[row.role] = parseAssistant(row.assistant);
  state.__wizmoniAssistantTemplates = { at: Date.now(), value };
  return value;
}

export function forgetAssistantTemplates(): void {
  delete state.__wizmoniAssistantTemplates;
}

export async function roleAssistantDefaults(): Promise<Record<Role, AssistantGrants>> {
  const templates = await assistantTemplates();
  return Object.fromEntries(ROLES.map((role) => [role, roleAssistant(role, templates)])) as Record<Role, AssistantGrants>;
}

export async function assistantGrantsFor(user: { assistant?: unknown }, role: Role): Promise<AssistantGrants> {
  return assistantOf(role, await assistantTemplates(), parseAssistant(user.assistant));
}

export async function assistantGrantsOf(userId: string): Promise<AssistantGrants> {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { role: true, assistant: true } });
  return assistantGrantsFor(user, user.role);
}

export async function projectAssistantGrants(userId: string, projectId: string): Promise<{ role: Role; grants: AssistantGrants; consoleAdmin: boolean } | null> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true, assistant: true, claims: true } });
  if (!user) return null;
  const role = await projectRoleOf(user, projectId);
  if (!role) return null;
  return { role, grants: await assistantGrantsFor(user, role), consoleAdmin: await holdsPermission({ role: user.role, claims: parseClaims(user.claims) }, 'admin') };
}

function clean(grants: AssistantGrants): AssistantGrants {
  return Object.fromEntries(ASSISTANT_GRANTS.map((grant) => [grant, Boolean(grants[grant])])) as AssistantGrants;
}

export async function saveAssistantTemplate(role: EditableRole, grants: AssistantGrants, actorId: string | null): Promise<AssistantGrants> {
  const value = assistantOverridesAgainst(roleAssistant(role, {}), clean(grants));
  await prisma.roleTemplate.upsert({ where: { role }, create: { role, claims: {}, assistant: value, updatedById: actorId }, update: { assistant: value, updatedById: actorId } });
  forgetAssistantTemplates();
  return roleAssistant(role, { [role]: value });
}

export async function resetAssistantTemplate(role: EditableRole): Promise<void> {
  await prisma.roleTemplate.updateMany({ where: { role }, data: { assistant: Prisma.DbNull } });
  forgetAssistantTemplates();
}

export async function saveUserAssistant(userId: string, role: Role, wanted: AssistantGrants | null): Promise<AssistantOverrides> {
  const overrides = wanted ? assistantOverridesAgainst(roleAssistant(role, await assistantTemplates()), clean(wanted)) : {};
  await prisma.user.update({ where: { id: userId }, data: { assistant: Object.keys(overrides).length ? overrides : Prisma.DbNull } });
  return overrides;
}
