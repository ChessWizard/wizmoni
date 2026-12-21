'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { ADVICE_PROMPT_MAX } from '@/core/auth/advisor';
import type { CleanAdvice } from '@/core/auth/advisor';
import { PROJECT_ROLES } from '@/core/auth/access';
import type { Claims } from '@/core/auth/claims';
import { AREAS, EDITABLE_ROLES, LEVELS, overridesAgainst } from '@/core/auth/claims';
import { ROLES, canAssign } from '@/core/auth/roles';
import { audit } from '@/services/audit/log';
import { setProjectRole } from '@/services/auth/access';
import { adviseAccess } from '@/services/auth/advisor';
import { forgetRoleTemplates, resetRoleTemplate, saveRoleTemplate, saveUserClaims } from '@/services/auth/claims';
import { requirePermission } from '@/services/auth/guard';
import { ASSISTANT_GRANTS, FIXED_ASSISTANT_ROLES } from '@/core/claude/access';
import type { AssistantGrants } from '@/core/claude/access';
import { resetAssistantTemplate, saveAssistantTemplate, saveUserAssistant } from '@/services/auth/assistant-access';
import { prisma } from '@/services/db/client';
import { getLocale } from '@/services/panel/locale';
import type { FormResult } from './actions';

const claimsSchema = z.object(Object.fromEntries(AREAS.map((area) => [area, z.enum(LEVELS)])) as Record<(typeof AREAS)[number], z.ZodEnum<{ [K in (typeof LEVELS)[number]]: K }>>);

export async function saveRoleTemplateAction(role: string, claims: Claims): Promise<FormResult> {
  const actor = await requirePermission('admin');
  const parsedRole = z.enum(EDITABLE_ROLES).safeParse(role);
  const parsed = claimsSchema.safeParse(claims);
  if (!parsedRole.success || !parsed.success) return { error: 'form.error.invalid' };
  if (!canAssign(actor.role, parsedRole.data)) return { error: 'users.error.role' };
  await saveRoleTemplate(parsedRole.data, parsed.data, actor.id);
  await audit('access.role', { role: parsedRole.data, claims: overridesAgainst(parsedRole.data, {}, parsed.data) }, { userId: actor.id });
  revalidatePath('/settings');
  return { ok: 'form.saved' };
}

export async function resetRoleTemplateAction(role: string): Promise<FormResult> {
  const actor = await requirePermission('admin');
  const parsedRole = z.enum(EDITABLE_ROLES).safeParse(role);
  if (!parsedRole.success) return { error: 'form.error.invalid' };
  if (!canAssign(actor.role, parsedRole.data)) return { error: 'users.error.role' };
  await resetRoleTemplate(parsedRole.data);
  await audit('access.roleReset', { role: parsedRole.data }, { userId: actor.id });
  revalidatePath('/settings');
  return { ok: 'claims.reset' };
}

const assistantSchema = z.object(Object.fromEntries(ASSISTANT_GRANTS.map((grant) => [grant, z.boolean()])) as Record<(typeof ASSISTANT_GRANTS)[number], z.ZodBoolean>);

export async function saveAssistantTemplateAction(role: string, grants: AssistantGrants): Promise<FormResult> {
  const actor = await requirePermission('admin');
  const parsedRole = z.enum(EDITABLE_ROLES).safeParse(role);
  const parsed = assistantSchema.safeParse(grants);
  if (!parsedRole.success || !parsed.success) return { error: 'form.error.invalid' };
  if (!canAssign(actor.role, parsedRole.data)) return { error: 'users.error.role' };
  const saved = await saveAssistantTemplate(parsedRole.data, parsed.data, actor.id);
  await audit('access.assistantRole', { role: parsedRole.data, granted: ASSISTANT_GRANTS.filter((grant) => saved[grant]) }, { userId: actor.id });
  revalidatePath('/settings');
  return { ok: 'form.saved' };
}

export async function resetAssistantTemplateAction(role: string): Promise<FormResult> {
  const actor = await requirePermission('admin');
  const parsedRole = z.enum(EDITABLE_ROLES).safeParse(role);
  if (!parsedRole.success) return { error: 'form.error.invalid' };
  if (!canAssign(actor.role, parsedRole.data)) return { error: 'users.error.role' };
  await resetAssistantTemplate(parsedRole.data);
  await audit('access.assistantRoleReset', { role: parsedRole.data }, { userId: actor.id });
  revalidatePath('/settings');
  return { ok: 'claims.reset' };
}

const userAccessSchema = z.object({
  role: z.enum(ROLES),
  claims: claimsSchema.nullable(),
  assistant: assistantSchema.nullable().optional(),
  projects: z.array(z.object({ slug: z.string().max(120), role: z.enum(PROJECT_ROLES).nullable() })).max(200).default([]),
});

export async function saveUserAccessAction(userId: string, input: z.input<typeof userAccessSchema>): Promise<FormResult> {
  const actor = await requirePermission('admin');
  const parsed = userAccessSchema.safeParse(input);
  if (!parsed.success) return { error: 'form.error.invalid' };
  const target = await prisma.user.findUnique({ where: { id: userId } });
  if (!target) return { error: 'users.error.missing' };
  if (target.id === actor.id || target.role === 'OWNER' || !canAssign(actor.role, target.role) || !canAssign(actor.role, parsed.data.role)) return { error: 'users.error.role' };
  const { role, claims, projects } = parsed.data;
  if (role !== target.role) await prisma.user.update({ where: { id: userId }, data: { role } });
  const overrides = await saveUserClaims(userId, role, claims);
  const assistant = parsed.data.assistant === undefined ? undefined : await saveUserAssistant(userId, role, FIXED_ASSISTANT_ROLES.includes(role) ? null : parsed.data.assistant);
  const slugs = projects.map((project) => project.slug);
  const found = slugs.length ? await prisma.project.findMany({ where: { slug: { in: slugs } }, select: { id: true, slug: true } }) : [];
  const idOf = new Map(found.map((project) => [project.slug, project.id]));
  for (const project of projects) {
    const id = idOf.get(project.slug);
    if (!id) continue;
    if (project.role && project.role !== 'NONE' && !canAssign(actor.role, project.role)) continue;
    await setProjectRole(id, userId, project.role, actor.id);
  }
  forgetRoleTemplates();
  await audit('claims.user', { email: target.email, from: target.role, to: role, claims: overrides, ...(assistant ? { assistant } : {}), projects }, { userId: actor.id });
  revalidatePath('/settings');
  return { ok: 'form.saved' };
}

export async function adviseAccessAction(userId: string | null, prompt: string): Promise<{ advice: CleanAdvice; model: string } | { error: string }> {
  const actor = await requirePermission('admin');
  const text = prompt.trim().slice(0, ADVICE_PROMPT_MAX);
  if (text.length < 8) return { error: 'claims.advice.error.short' };
  const result = await adviseAccess({ actorId: actor.id, actorRole: actor.role, userId, prompt: text, language: await getLocale() });
  if ('error' in result) return result;
  await audit('access.advised', { userId, role: result.advice.role, changes: result.advice.changes.length, projects: result.advice.projects.length, model: result.model }, { userId: actor.id });
  return result;
}
