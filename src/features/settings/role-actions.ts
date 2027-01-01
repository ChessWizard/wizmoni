'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import type { CleanAdvice } from '@/core/auth/advisor';
import { PROJECT_ROLES } from '@/core/auth/access';
import type { Claims } from '@/core/auth/claims';
import { DEFAULT_CLAIMS, EDITABLE_ROLES, claimsFrom, givesTooMuch, overridesAgainst, parseClaims } from '@/core/auth/claims';
import { ROLES, canAssign, canManagePerson } from '@/core/auth/roles';
import type { AssistantGrants } from '@/core/claude/access';
import { ASSISTANT_GRANTS, DEFAULT_ASSISTANT, grantsAbove } from '@/core/claude/access';
import { toldFailure } from '@/core/claude/attempts';
import { textProblem } from '@/core/claude/text';
import { audit } from '@/services/audit/log';
import { adviseAccess } from '@/services/auth/advisor';
import { assistantGrantsOf, resetAssistantTemplate, saveAssistantTemplate } from '@/services/auth/assistant-access';
import { accessFor, forgetRoleTemplates, resetRoleTemplate, saveRoleTemplate } from '@/services/auth/claims';
import { requirePermission } from '@/services/auth/guard';
import type { PersonEvent } from '@/services/auth/people';
import { personAccess, personHistory, projectChanges, roleBase, savePersonAccess } from '@/services/auth/people';
import { prisma } from '@/services/db/client';
import { getLocale } from '@/services/panel/locale';
import { fileIdsSchema, withRequestFiles } from '@/services/files/request';
import type { FormResult } from './actions';

const claimsSchema = z.custom<Claims>((value) => claimsFrom(value) !== null).transform((value) => claimsFrom(value) ?? value);
const overridesSchema = z.record(z.string().max(80), z.string().max(12)).transform((value) => parseClaims(value));

export async function saveRoleTemplateAction(role: string, claims: Claims): Promise<FormResult> {
  const actor = await requirePermission('admin');
  const parsedRole = z.enum(EDITABLE_ROLES).safeParse(role);
  const parsed = claimsSchema.safeParse(claims);
  if (!parsedRole.success || !parsed.success) return { error: 'form.error.invalid' };
  if (!canAssign(actor.role, parsedRole.data)) return { error: 'users.error.role' };
  const [own, current] = await Promise.all([accessFor(actor, actor.role), roleBase(parsedRole.data)]);
  if (givesTooMuch(own.claims, parsed.data, [current.claims, DEFAULT_CLAIMS[parsedRole.data]])) return { error: 'users.error.above' };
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
  const [own, current] = await Promise.all([assistantGrantsOf(actor.id), roleBase(parsedRole.data)]);
  if (grantsAbove(own, parsed.data, [current.assistant, DEFAULT_ASSISTANT[parsedRole.data]]).length) return { error: 'users.error.above' };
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
  allProjects: z.boolean().optional(),
  projects: z.array(z.object({ slug: z.string().max(120), role: z.enum(PROJECT_ROLES).nullable(), claims: overridesSchema.default({}) })).max(500).default([]),
});

export async function saveUserAccessAction(userId: string, input: z.input<typeof userAccessSchema>): Promise<FormResult> {
  const actor = await requirePermission('admin');
  const parsed = userAccessSchema.safeParse(input);
  if (!parsed.success) return { error: 'form.error.invalid' };
  if (userId === actor.id) return { error: 'users.error.self' };
  const target = await prisma.user.findUnique({ where: { id: userId } });
  if (!target) return { error: 'users.error.missing' };
  const { role, claims } = parsed.data;
  if (!canManagePerson(actor, target) || !canAssign(actor.role, role)) return { error: 'users.error.role' };
  const [own, ownGrants, before, base] = await Promise.all([accessFor(actor, actor.role), assistantGrantsOf(actor.id), personAccess(target), roleBase(role)]);
  if (claims && givesTooMuch(own.claims, claims, [before.claims, base.claims])) return { error: 'users.error.above' };
  const assistant = parsed.data.assistant;
  if (assistant && grantsAbove(ownGrants, assistant, [before.assistant, base.assistant]).length) return { error: 'users.error.above' };
  const projects = await projectChanges({ actor: { role: actor.role, claims: own.claims }, target, role, claims, wanted: parsed.data.projects });
  if (projects.refused) return { error: projects.refused === 'role' ? 'members.error.above' : 'users.error.above' };
  const change = await savePersonAccess({ target, role, claims, assistant, allProjects: parsed.data.allProjects ?? target.allProjects, projects: projects.changes, by: actor.name || actor.email });
  forgetRoleTemplates();
  await audit(
    'claims.user',
    {
      userId,
      email: target.email,
      from: target.role,
      to: role,
      changes: change.claims.map(({ area, from, to }) => ({ area, from, to })),
      features: change.features,
      ...(change.allProjects === null ? {} : { allProjects: change.allProjects }),
      granted: change.granted,
      revoked: change.revoked,
      projects: change.projects,
    },
    { userId: actor.id },
  );
  revalidatePath('/settings');
  return { ok: 'people.saved' };
}

export async function personHistoryAction(userId: string): Promise<PersonEvent[]> {
  await requirePermission('admin');
  return personHistory(userId);
}

export async function adviseAccessAction(userId: string | null, prompt: string, files: unknown = []): Promise<{ advice: CleanAdvice; model: string } | { error: string }> {
  const actor = await requirePermission('admin');
  const text = prompt.trim();
  if (text.length < 8) return { error: 'claims.advice.error.short' };
  const long = textProblem(text);
  if (long) return { error: long };
  const language = await getLocale();
  const result = await withRequestFiles(fileIdsSchema.parse(files), { ownerId: actor.id, place: 'access', projectId: null }, (attached) => adviseAccess({ actorId: actor.id, actorRole: actor.role, userId, prompt: text, language, files: attached })).catch((error: unknown) => ({ error: toldFailure(error) }));
  if ('error' in result) return result;
  await audit('access.advised', { userId, role: result.advice.role, changes: result.advice.changes.length, projects: result.advice.projects.length, model: result.model }, { userId: actor.id });
  return result;
}
