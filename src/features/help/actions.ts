'use server';

import { z } from 'zod';
import { revalidatePath } from '@/services/panel/revalidate';
import { HELP_ICONS, HELP_KINDS, HELP_LANGUAGES, helpCenterInputSchema, helpPageInputSchema, helpSectionInputSchema, helpTranslationInputSchema } from '@/core/help/model';
import type { HelpDraft, PlannedSection } from '@/core/help/plan';
import { audit } from '@/services/audit/log';
import { requirePermission } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';
import type { DomainCheck } from '@/services/status/domains';
import type { PlanInput } from '@/services/help/centers';
import { HelpError, applyHelpPlan, deleteHelpCenter, deletePage, deleteSection, deleteTranslation, movePage, moveSection, pageOf, publishAll, publishPage, publishTranslation, saveHelpCenter, savePage, saveSection, saveTranslation } from '@/services/help/centers';
import { checkHelpDomain } from '@/services/help/domains';
import { MAX_PROMPT, MAX_REFERENCE, draftHelpPage, planHelpCenter, translateHelpPage } from '@/services/help/writer';

type Result = { ok: true } | { error: string };

function firstIssue(error: z.ZodError): string {
  const message = error.issues[0]?.message ?? '';
  return /^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9]+)+$/.test(message) ? message : 'form.error.invalid';
}

function refresh(): void {
  revalidatePath('/p', 'layout');
  revalidatePath('/help', 'layout');
}

async function guarded<T extends object>(run: () => Promise<T>): Promise<T | { error: string }> {
  try {
    const value = await run();
    refresh();
    return value;
  } catch (error) {
    if (error instanceof HelpError) return { error: error.message };
    throw error;
  }
}

const directionSchema = z.union([z.literal(-1), z.literal(1)]);
const idSchema = z.string().trim().min(1).max(64);
const languageSchema = z.enum(HELP_LANGUAGES);

export async function saveHelpCenterAction(projectId: string, input: unknown): Promise<{ ok: true; slug: string } | { error: string }> {
  const user = await requirePermission('configure', projectId);
  const parsed = helpCenterInputSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  return guarded(async () => {
    const saved = await saveHelpCenter(projectId, parsed.data);
    await audit('help.saved', { slug: saved.slug, enabled: saved.enabled, domain: saved.domain, language: saved.language, languages: saved.languages }, { projectId, userId: user.id });
    return { ok: true as const, slug: saved.slug };
  });
}

export async function deleteHelpCenterAction(projectId: string): Promise<Result> {
  const user = await requirePermission('configure', projectId);
  return guarded(async () => {
    const removed = await deleteHelpCenter(projectId);
    if (removed) await audit('help.deleted', { slug: removed.slug }, { projectId, userId: user.id });
    return { ok: true as const };
  });
}

export async function checkHelpDomainAction(projectId: string): Promise<DomainCheck | { error: string }> {
  await requirePermission('configure', projectId);
  const center = await prisma.helpCenter.findUnique({ where: { projectId }, select: { id: true, domain: true } });
  if (!center?.domain) return { error: 'help.error.noDomain' };
  return checkHelpDomain(center.id, center.domain);
}

export async function saveHelpSectionAction(projectId: string, id: string | null, input: unknown): Promise<{ ok: true; id: string } | { error: string }> {
  const user = await requirePermission('operate', projectId);
  const parsed = helpSectionInputSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  return guarded(async () => {
    const saved = await saveSection(projectId, id, parsed.data);
    await audit(id ? 'help.section.updated' : 'help.section.created', { slug: saved.slug, title: saved.title }, { projectId, userId: user.id });
    return { ok: true as const, id: saved.id };
  });
}

export async function deleteHelpSectionAction(projectId: string, id: string): Promise<Result> {
  const user = await requirePermission('operate', projectId);
  return guarded(async () => {
    const removed = await deleteSection(projectId, id);
    if (removed) await audit('help.section.deleted', { slug: removed.slug, title: removed.title }, { projectId, userId: user.id });
    return { ok: true as const };
  });
}

export async function moveHelpSectionAction(projectId: string, id: string, direction: unknown): Promise<Result> {
  await requirePermission('operate', projectId);
  const parsed = directionSchema.safeParse(direction);
  if (!parsed.success) return { error: 'form.error.invalid' };
  return guarded(async () => {
    await moveSection(projectId, id, parsed.data);
    return { ok: true as const };
  });
}

export async function saveHelpPageAction(projectId: string, id: string | null, input: unknown): Promise<{ ok: true; id: string } | { error: string }> {
  const user = await requirePermission('operate', projectId);
  const parsed = helpPageInputSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  return guarded(async () => {
    const saved = await savePage(projectId, id, parsed.data, user.id);
    await audit(id ? 'help.page.updated' : 'help.page.created', { slug: saved.slug, title: saved.title }, { projectId, userId: user.id });
    return { ok: true as const, id: saved.id };
  });
}

export async function deleteHelpPageAction(projectId: string, id: string): Promise<Result> {
  const user = await requirePermission('operate', projectId);
  return guarded(async () => {
    const removed = await deletePage(projectId, id);
    if (removed) await audit('help.page.deleted', { slug: removed.slug, title: removed.title }, { projectId, userId: user.id });
    return { ok: true as const };
  });
}

export async function moveHelpPageAction(projectId: string, id: string, direction: unknown): Promise<Result> {
  await requirePermission('operate', projectId);
  const parsed = directionSchema.safeParse(direction);
  if (!parsed.success) return { error: 'form.error.invalid' };
  return guarded(async () => {
    await movePage(projectId, id, parsed.data);
    return { ok: true as const };
  });
}

export async function publishHelpPageAction(projectId: string, id: string, live: boolean): Promise<Result> {
  const user = await requirePermission('operate', projectId);
  return guarded(async () => {
    const saved = await publishPage(projectId, id, live === true);
    if (saved) await audit(live ? 'help.page.published' : 'help.page.unpublished', { slug: saved.slug, title: saved.title }, { projectId, userId: user.id });
    return { ok: true as const };
  });
}

export async function saveHelpTranslationAction(projectId: string, pageId: string, language: unknown, input: unknown): Promise<Result> {
  const user = await requirePermission('operate', projectId);
  const code = languageSchema.safeParse(language);
  if (!code.success) return { error: 'help.error.language' };
  const parsed = helpTranslationInputSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  return guarded(async () => {
    const saved = await saveTranslation(projectId, pageId, code.data, parsed.data, user.id);
    await audit('help.translation.saved', { pageId, language: code.data, title: saved.title }, { projectId, userId: user.id });
    return { ok: true as const };
  });
}

export async function publishHelpTranslationAction(projectId: string, pageId: string, language: unknown, live: boolean): Promise<Result> {
  const user = await requirePermission('operate', projectId);
  const code = languageSchema.safeParse(language);
  if (!code.success) return { error: 'help.error.language' };
  return guarded(async () => {
    const saved = await publishTranslation(projectId, pageId, code.data, live === true);
    if (saved) await audit(live ? 'help.translation.published' : 'help.translation.unpublished', { pageId, language: code.data, title: saved.title }, { projectId, userId: user.id });
    return { ok: true as const };
  });
}

export async function deleteHelpTranslationAction(projectId: string, pageId: string, language: unknown): Promise<Result> {
  const user = await requirePermission('operate', projectId);
  const code = languageSchema.safeParse(language);
  if (!code.success) return { error: 'help.error.language' };
  return guarded(async () => {
    const removed = await deleteTranslation(projectId, pageId, code.data);
    if (removed) await audit('help.translation.deleted', { pageId, language: code.data, title: removed.title }, { projectId, userId: user.id });
    return { ok: true as const };
  });
}

export async function translateHelpPageAction(projectId: string, pageId: string, language: unknown): Promise<{ draft: HelpDraft; analysisId: string } | { error: string }> {
  const user = await requirePermission('operate', projectId);
  const code = languageSchema.safeParse(language);
  if (!code.success) return { error: 'help.error.language' };
  if (!idSchema.safeParse(pageId).success) return { error: 'help.error.pageMissing' };
  const result = await translateHelpPage({ projectId, userId: user.id, pageId, language: code.data });
  if ('error' in result) return { error: result.error };
  await audit('help.translated', { pageId, language: code.data, analysisId: result.analysisId }, { projectId, userId: user.id });
  return { draft: result.draft, analysisId: result.analysisId };
}

export async function publishAllHelpAction(projectId: string): Promise<{ ok: true; count: number } | { error: string }> {
  const user = await requirePermission('operate', projectId);
  return guarded(async () => {
    const count = await publishAll(projectId);
    if (count) await audit('help.published', { pages: count }, { projectId, userId: user.id });
    return { ok: true as const, count };
  });
}

const claudeInputSchema = z.object({
  prompt: z.string().trim().max(MAX_PROMPT, 'help.claude.error.prompt').default(''),
  reference: z.string().max(MAX_REFERENCE, 'help.claude.error.reference').default(''),
});

export async function planHelpAction(projectId: string, input: unknown): Promise<{ sections: PlannedSection[]; summary: string; analysisId: string } | { error: string }> {
  const user = await requirePermission('operate', projectId);
  const parsed = claudeInputSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  if (!parsed.data.prompt && !parsed.data.reference.trim()) return { error: 'help.claude.error.empty' };
  const result = await planHelpCenter({ projectId, userId: user.id, prompt: parsed.data.prompt, reference: parsed.data.reference });
  if ('error' in result) return { error: result.error };
  await audit('help.planned', { sections: result.sections.length, pages: result.sections.reduce((sum, section) => sum + section.pages.length, 0), analysisId: result.analysisId }, { projectId, userId: user.id });
  return { sections: result.sections, summary: result.summary, analysisId: result.analysisId };
}

const planPageSchema = helpPageInputSchema.omit({ sectionId: true });
const planSchema = z
  .array(
    z.object({
      title: z.string(),
      slug: z.string(),
      description: z.string().default(''),
      icon: z.enum(HELP_ICONS).nullable().default(null),
      pages: z.array(planPageSchema).min(1).max(40),
    }),
  )
  .min(1)
  .max(20);

export async function applyHelpPlanAction(projectId: string, input: unknown): Promise<{ ok: true; sections: number; pages: number } | { error: string }> {
  const user = await requirePermission('operate', projectId);
  const parsed = planSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const sections: PlanInput[] = [];
  for (const section of parsed.data) {
    const head = helpSectionInputSchema.safeParse({ title: section.title, slug: section.slug, description: section.description, icon: section.icon });
    if (!head.success) return { error: firstIssue(head.error) };
    sections.push({ ...head.data, pages: section.pages.map((page) => ({ ...page, sectionId: null })) });
  }
  return guarded(async () => {
    const created = await applyHelpPlan(projectId, sections, user.id);
    await audit('help.planApplied', created, { projectId, userId: user.id });
    return { ok: true as const, ...created };
  });
}

const draftInputSchema = claudeInputSchema.extend({
  mode: z.enum(['write', 'improve']),
  language: languageSchema.nullable().default(null),
  current: z.object({
    title: z.string().trim().min(1).max(160),
    summary: z.string().max(300).default(''),
    kind: z.enum(HELP_KINDS).default('guide'),
    tags: z.array(z.string().max(32)).max(12).default([]),
    body: z.string().max(60_000).default(''),
  }),
});

export async function draftHelpPageAction(projectId: string, pageId: string, input: unknown): Promise<{ draft: HelpDraft; analysisId: string } | { error: string }> {
  const user = await requirePermission('operate', projectId);
  if (!idSchema.safeParse(pageId).success || !(await pageOf(projectId, pageId))) return { error: 'help.error.pageMissing' };
  const parsed = draftInputSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  if (parsed.data.mode === 'improve' && !parsed.data.current.body.trim()) return { error: 'help.claude.error.nothingToImprove' };
  const result = await draftHelpPage({ projectId, userId: user.id, pageId, language: parsed.data.language, mode: parsed.data.mode, prompt: parsed.data.prompt, reference: parsed.data.reference, current: parsed.data.current });
  if ('error' in result) return { error: result.error };
  await audit('help.drafted', { pageId, mode: parsed.data.mode, analysisId: result.analysisId }, { projectId, userId: user.id });
  return { draft: result.draft, analysisId: result.analysisId };
}
