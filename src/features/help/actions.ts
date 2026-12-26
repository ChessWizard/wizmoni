'use server';

import { z } from 'zod';
import { revalidatePath } from '@/services/panel/revalidate';
import { helpGlossaryInputSchema } from '@/core/help/glossary';
import { HELP_ICONS, HELP_KINDS, HELP_LANGUAGES, helpCenterInputSchema, helpDomainInputSchema, helpDuplicateInputSchema, helpPageInputSchema, helpSectionInputSchema, helpTranslationInputSchema } from '@/core/help/model';
import type { HelpBlueprint, HelpDraft, PlannedSection } from '@/core/help/plan';
import { HELP_LANGUAGE_STYLES, HELP_PAGE_STYLES, helpPagePathSchema, helpRoutingInputSchema } from '@/core/help/routing';
import { audit } from '@/services/audit/log';
import { requireFeature } from '@/services/auth/guard';
import type { DomainCheck } from '@/services/status/domains';
import type { PlanInput } from '@/services/help/centers';
import {
  HelpError,
  addHelpDomain,
  applyHelpPlan,
  createHelpCenter,
  deleteHelpCenter,
  deletePage,
  deleteSection,
  deleteTranslation,
  domainOfCenter,
  duplicateHelpCenter,
  helpCenterOf,
  markHelpDomain,
  markTranslationsSynced,
  moveHelpCenter,
  movePage,
  moveSection,
  pageOf,
  publishAll,
  publishPage,
  publishTranslation,
  publishTranslations,
  removeHelpDomain,
  saveGlossary,
  saveHelpCenter,
  savePage,
  saveRouting,
  saveSection,
  saveTranslation,
  updateHelpDomain,
} from '@/services/help/centers';
import { checkHelpDomain } from '@/services/help/domains';
import type { TranslateJobResult } from '@/services/help/writer';
import { MAX_PROMPT, MAX_REFERENCE, blueprintHelpCenter, draftHelpPage, planHelpCenter, translateHelpPage, translationJobs, writePageDraft } from '@/services/help/writer';
import { fileIdsSchema, withRequestFiles } from '@/services/files/request';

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
const pairsSchema = z.array(z.object({ pageId: idSchema, language: languageSchema })).min(1).max(4000);

function scopeOf(user: { id: string }, projectId: string) {
  return { projectId, userId: user.id };
}

async function projectOfCenter(centerId: string): Promise<string> {
  const center = await helpCenterOf(centerId);
  if (!center) throw new HelpError('help.error.missing');
  return center.projectId;
}

export async function createHelpCenterAction(projectId: string, input: unknown): Promise<{ ok: true; id: string; slug: string } | { error: string }> {
  const user = await requireFeature('help.centers', projectId);
  const parsed = helpCenterInputSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  return guarded(async () => {
    const saved = await createHelpCenter(projectId, parsed.data);
    await audit('help.created', { slug: saved.slug, title: saved.title, language: saved.language }, scopeOf(user, projectId));
    return { ok: true as const, id: saved.id, slug: saved.slug };
  });
}

export async function saveHelpCenterAction(centerId: string, input: unknown): Promise<{ ok: true; slug: string } | { error: string }> {
  const user = await requireFeature('help.centers', { helpCenter: centerId });
  const parsed = helpCenterInputSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  return guarded(async () => {
    const saved = await saveHelpCenter(centerId, parsed.data);
    await audit('help.saved', { slug: saved.slug, enabled: saved.enabled, language: saved.language, languages: saved.languages }, scopeOf(user, saved.projectId));
    return { ok: true as const, slug: saved.slug };
  });
}

export async function deleteHelpCenterAction(centerId: string): Promise<Result> {
  const user = await requireFeature('help.centers', { helpCenter: centerId });
  return guarded(async () => {
    const removed = await deleteHelpCenter(centerId);
    if (removed) await audit('help.deleted', { slug: removed.slug }, scopeOf(user, removed.projectId));
    return { ok: true as const };
  });
}

export async function duplicateHelpCenterAction(centerId: string, input: unknown): Promise<{ ok: true; id: string } | { error: string }> {
  const user = await requireFeature('help.centers', { helpCenter: centerId });
  const parsed = helpDuplicateInputSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  return guarded(async () => {
    const copy = await duplicateHelpCenter(centerId, parsed.data, user.id);
    await audit('help.duplicated', { from: centerId, slug: copy.slug }, scopeOf(user, copy.projectId));
    return { ok: true as const, id: copy.id };
  });
}

export async function moveHelpCenterAction(centerId: string, direction: unknown): Promise<Result> {
  await requireFeature('help.centers', { helpCenter: centerId });
  const parsed = directionSchema.safeParse(direction);
  if (!parsed.success) return { error: 'form.error.invalid' };
  return guarded(async () => {
    await moveHelpCenter(centerId, parsed.data);
    return { ok: true as const };
  });
}

export async function saveHelpRoutingAction(centerId: string, input: unknown): Promise<Result> {
  const user = await requireFeature('help.centers.routing', { helpCenter: centerId });
  const parsed = helpRoutingInputSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  return guarded(async () => {
    const saved = await saveRouting(centerId, parsed.data);
    await audit('help.routing.saved', { slug: saved.slug, languageStyle: parsed.data.languageStyle, pageStyle: parsed.data.pageStyle, searchPath: parsed.data.searchPath, basePath: parsed.data.basePath, redirects: parsed.data.redirects.length }, scopeOf(user, saved.projectId));
    return { ok: true as const };
  });
}

export async function saveHelpGlossaryAction(centerId: string, input: unknown): Promise<Result> {
  const user = await requireFeature('help.translate', { helpCenter: centerId });
  const parsed = helpGlossaryInputSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  return guarded(async () => {
    const saved = await saveGlossary(centerId, parsed.data);
    await audit('help.glossary.saved', { slug: saved.slug, terms: parsed.data.terms.length, keep: parsed.data.keep.length }, scopeOf(user, saved.projectId));
    return { ok: true as const };
  });
}

export async function addHelpDomainAction(centerId: string, input: unknown): Promise<Result> {
  const user = await requireFeature('help.centers.domains', { helpCenter: centerId });
  const parsed = helpDomainInputSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  return guarded(async () => {
    const saved = await addHelpDomain(centerId, parsed.data);
    await audit('help.domain.added', { host: saved.host, language: saved.language, primary: saved.primary }, scopeOf(user, await projectOfCenter(centerId)));
    return { ok: true as const };
  });
}

const domainPatchSchema = z.object({ language: languageSchema.nullable().optional(), primary: z.literal(true).optional() });

export async function updateHelpDomainAction(centerId: string, domainId: string, input: unknown): Promise<Result> {
  const user = await requireFeature('help.centers.domains', { helpCenter: centerId });
  const parsed = domainPatchSchema.safeParse(input);
  if (!parsed.success) return { error: 'form.error.invalid' };
  return guarded(async () => {
    const saved = await updateHelpDomain(centerId, domainId, parsed.data);
    if (saved) await audit('help.domain.updated', { host: saved.host, language: saved.language, primary: saved.primary }, scopeOf(user, await projectOfCenter(centerId)));
    return { ok: true as const };
  });
}

export async function removeHelpDomainAction(centerId: string, domainId: string): Promise<Result> {
  const user = await requireFeature('help.centers.domains', { helpCenter: centerId });
  return guarded(async () => {
    const removed = await removeHelpDomain(centerId, domainId);
    if (removed) await audit('help.domain.removed', { host: removed.host }, scopeOf(user, await projectOfCenter(centerId)));
    return { ok: true as const };
  });
}

export async function checkHelpDomainAction(centerId: string, domainId: string): Promise<DomainCheck | { error: string }> {
  await requireFeature('help.centers.domains', { helpCenter: centerId });
  const domain = await domainOfCenter(centerId, domainId);
  if (!domain) return { error: 'help.error.noDomain' };
  const check = await checkHelpDomain(centerId, domain.host);
  const ok = check.https === 'ok';
  if (ok !== (domain.verifiedAt !== null)) {
    await markHelpDomain(centerId, domainId, ok);
    refresh();
  }
  return check;
}

export async function saveHelpSectionAction(centerId: string, id: string | null, input: unknown): Promise<{ ok: true; id: string } | { error: string }> {
  const user = await requireFeature('help.write', { helpCenter: centerId });
  const parsed = helpSectionInputSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  return guarded(async () => {
    const saved = await saveSection(centerId, id, parsed.data);
    await audit(id ? 'help.section.updated' : 'help.section.created', { slug: saved.slug, title: saved.title }, scopeOf(user, await projectOfCenter(centerId)));
    return { ok: true as const, id: saved.id };
  });
}

export async function deleteHelpSectionAction(centerId: string, id: string): Promise<Result> {
  const user = await requireFeature('help.write', { helpCenter: centerId });
  return guarded(async () => {
    const removed = await deleteSection(centerId, id);
    if (removed) await audit('help.section.deleted', { slug: removed.slug, title: removed.title }, scopeOf(user, await projectOfCenter(centerId)));
    return { ok: true as const };
  });
}

export async function moveHelpSectionAction(centerId: string, id: string, direction: unknown): Promise<Result> {
  await requireFeature('help.write', { helpCenter: centerId });
  const parsed = directionSchema.safeParse(direction);
  if (!parsed.success) return { error: 'form.error.invalid' };
  return guarded(async () => {
    await moveSection(centerId, id, parsed.data);
    return { ok: true as const };
  });
}

export async function saveHelpPageAction(centerId: string, id: string | null, input: unknown): Promise<{ ok: true; id: string } | { error: string }> {
  const user = await requireFeature('help.write', { helpCenter: centerId });
  const parsed = helpPageInputSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  return guarded(async () => {
    const saved = await savePage(centerId, id, parsed.data, user.id);
    await audit(id ? 'help.page.updated' : 'help.page.created', { slug: saved.slug, title: saved.title }, scopeOf(user, await projectOfCenter(centerId)));
    return { ok: true as const, id: saved.id };
  });
}

export async function deleteHelpPageAction(centerId: string, id: string): Promise<Result> {
  const user = await requireFeature('help.write', { helpCenter: centerId });
  return guarded(async () => {
    const removed = await deletePage(centerId, id);
    if (removed) await audit('help.page.deleted', { slug: removed.slug, title: removed.title }, scopeOf(user, await projectOfCenter(centerId)));
    return { ok: true as const };
  });
}

export async function moveHelpPageAction(centerId: string, id: string, direction: unknown): Promise<Result> {
  await requireFeature('help.write', { helpCenter: centerId });
  const parsed = directionSchema.safeParse(direction);
  if (!parsed.success) return { error: 'form.error.invalid' };
  return guarded(async () => {
    await movePage(centerId, id, parsed.data);
    return { ok: true as const };
  });
}

export async function publishHelpPageAction(centerId: string, id: string, live: boolean): Promise<Result> {
  const user = await requireFeature('help.publish', { helpCenter: centerId });
  return guarded(async () => {
    const saved = await publishPage(centerId, id, live === true);
    if (saved) await audit(live ? 'help.page.published' : 'help.page.unpublished', { slug: saved.slug, title: saved.title }, scopeOf(user, await projectOfCenter(centerId)));
    return { ok: true as const };
  });
}

export async function saveHelpTranslationAction(centerId: string, pageId: string, language: unknown, input: unknown): Promise<Result> {
  const user = await requireFeature('help.translate', { helpCenter: centerId });
  const code = languageSchema.safeParse(language);
  if (!code.success) return { error: 'help.error.language' };
  const parsed = helpTranslationInputSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  return guarded(async () => {
    const saved = await saveTranslation(centerId, pageId, code.data, parsed.data, user.id);
    await audit('help.translation.saved', { pageId, language: code.data, title: saved.title }, scopeOf(user, await projectOfCenter(centerId)));
    return { ok: true as const };
  });
}

export async function publishHelpTranslationAction(centerId: string, pageId: string, language: unknown, live: boolean): Promise<Result> {
  const user = await requireFeature('help.publish', { helpCenter: centerId });
  const code = languageSchema.safeParse(language);
  if (!code.success) return { error: 'help.error.language' };
  return guarded(async () => {
    const saved = await publishTranslation(centerId, pageId, code.data, live === true);
    if (saved) await audit(live ? 'help.translation.published' : 'help.translation.unpublished', { pageId, language: code.data, title: saved.title }, scopeOf(user, await projectOfCenter(centerId)));
    return { ok: true as const };
  });
}

export async function deleteHelpTranslationAction(centerId: string, pageId: string, language: unknown): Promise<Result> {
  const user = await requireFeature('help.translate', { helpCenter: centerId });
  const code = languageSchema.safeParse(language);
  if (!code.success) return { error: 'help.error.language' };
  return guarded(async () => {
    const removed = await deleteTranslation(centerId, pageId, code.data);
    if (removed) await audit('help.translation.deleted', { pageId, language: code.data, title: removed.title }, scopeOf(user, await projectOfCenter(centerId)));
    return { ok: true as const };
  });
}

export async function publishHelpTranslationsAction(centerId: string, input: unknown): Promise<{ ok: true; count: number } | { error: string }> {
  const user = await requireFeature('help.publish', { helpCenter: centerId });
  const parsed = pairsSchema.safeParse(input);
  if (!parsed.success) return { error: 'form.error.invalid' };
  return guarded(async () => {
    const count = await publishTranslations(centerId, parsed.data);
    if (count) await audit('help.translations.published', { count }, scopeOf(user, await projectOfCenter(centerId)));
    return { ok: true as const, count };
  });
}

export async function markHelpTranslationsSyncedAction(centerId: string, input: unknown): Promise<{ ok: true; count: number } | { error: string }> {
  const user = await requireFeature('help.translate', { helpCenter: centerId });
  const parsed = pairsSchema.safeParse(input);
  if (!parsed.success) return { error: 'form.error.invalid' };
  return guarded(async () => {
    const count = await markTranslationsSynced(centerId, parsed.data);
    if (count) await audit('help.translations.synced', { count }, scopeOf(user, await projectOfCenter(centerId)));
    return { ok: true as const, count };
  });
}

export async function translateHelpPageAction(centerId: string, pageId: string, language: unknown): Promise<{ draft: HelpDraft; analysisId: string } | { error: string }> {
  const user = await requireFeature('help.translate', { helpCenter: centerId });
  const code = languageSchema.safeParse(language);
  if (!code.success) return { error: 'help.error.language' };
  if (!idSchema.safeParse(pageId).success) return { error: 'help.error.pageMissing' };
  const result = await translateHelpPage({ centerId, userId: user.id, pageId, language: code.data });
  if ('error' in result) return { error: result.error };
  await audit('help.translated', { pageId, language: code.data, analysisId: result.analysisId }, scopeOf(user, await projectOfCenter(centerId)));
  return { draft: result.draft, analysisId: result.analysisId };
}

const jobsInputSchema = z.object({
  items: z.union([z.literal('all'), z.array(z.union([z.object({ kind: z.literal('page'), pageId: idSchema }), z.object({ kind: z.literal('texts') })])).min(1).max(500)]),
  languages: z.array(languageSchema).min(1).max(HELP_LANGUAGES.length),
  only: z.enum(['missing', 'outdated', 'both']).default('both'),
});

export async function helpTranslationJobsAction(centerId: string, input: unknown): Promise<{ jobs: { item: TranslateJobResult['item']; language: TranslateJobResult['language'] }[] } | { error: string }> {
  await requireFeature('help.translate', { helpCenter: centerId });
  const parsed = jobsInputSchema.safeParse(input);
  if (!parsed.success) return { error: 'form.error.invalid' };
  return { jobs: await translationJobs(centerId, parsed.data) };
}

export async function publishAllHelpAction(centerId: string): Promise<{ ok: true; count: number } | { error: string }> {
  const user = await requireFeature('help.publish', { helpCenter: centerId });
  return guarded(async () => {
    const count = await publishAll(centerId);
    if (count) await audit('help.published', { pages: count }, scopeOf(user, await projectOfCenter(centerId)));
    return { ok: true as const, count };
  });
}

const claudeInputSchema = z.object({
  prompt: z.string().trim().max(MAX_PROMPT, 'help.claude.error.prompt').default(''),
  reference: z.string().max(MAX_REFERENCE, 'help.claude.error.reference').default(''),
  files: fileIdsSchema,
});

export async function planHelpAction(centerId: string, input: unknown): Promise<{ sections: PlannedSection[]; summary: string; analysisId: string } | { error: string }> {
  const user = await requireFeature('help.claude', { helpCenter: centerId });
  const parsed = claudeInputSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  if (!parsed.data.prompt && !parsed.data.reference.trim() && !parsed.data.files.length) return { error: 'help.claude.error.empty' };
  const result = await withRequestFiles(parsed.data.files, { ownerId: user.id, place: 'help', projectId: await projectOfCenter(centerId) }, (files) => planHelpCenter({ centerId, userId: user.id, prompt: parsed.data.prompt, reference: parsed.data.reference, files }));
  if ('error' in result) return { error: result.error };
  await audit('help.planned', { sections: result.sections.length, pages: result.sections.reduce((sum, section) => sum + section.pages.length, 0), analysisId: result.analysisId }, scopeOf(user, await projectOfCenter(centerId)));
  return { sections: result.sections, summary: result.summary, analysisId: result.analysisId };
}

export async function blueprintHelpAction(projectId: string, centerId: string | null, input: unknown): Promise<{ blueprint: HelpBlueprint; analysisId: string } | { error: string }> {
  const user = centerId ? await requireFeature(['help.centers', 'help.claude'], { helpCenter: centerId }, projectId) : await requireFeature(['help.centers', 'help.claude'], projectId);
  const parsed = claudeInputSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  if (!parsed.data.prompt && !parsed.data.reference.trim() && !parsed.data.files.length) return { error: 'help.claude.error.empty' };
  const result = await withRequestFiles(parsed.data.files, { ownerId: user.id, place: 'help', projectId }, (files) => blueprintHelpCenter({ projectId, centerId, userId: user.id, prompt: parsed.data.prompt, reference: parsed.data.reference, files }));
  if ('error' in result) return { error: result.error };
  await audit('help.blueprinted', { centerId, sections: result.blueprint.sections.length, analysisId: result.analysisId }, scopeOf(user, projectId));
  return { blueprint: result.blueprint, analysisId: result.analysisId };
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
  .max(20);

function planInputs(sections: z.infer<typeof planSchema>): PlanInput[] | { error: string } {
  const out: PlanInput[] = [];
  for (const section of sections) {
    const head = helpSectionInputSchema.safeParse({ title: section.title, slug: section.slug, description: section.description, icon: section.icon });
    if (!head.success) return { error: firstIssue(head.error) };
    out.push({ ...head.data, pages: section.pages.map((page) => ({ ...page, sectionId: null })) });
  }
  return out;
}

export async function applyHelpPlanAction(centerId: string, input: unknown): Promise<{ ok: true; sections: number; pages: number } | { error: string }> {
  const user = await requireFeature(['help.write', 'help.claude'], { helpCenter: centerId });
  const parsed = planSchema.min(1).safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const sections = planInputs(parsed.data);
  if ('error' in sections) return sections;
  return guarded(async () => {
    const created = await applyHelpPlan(centerId, sections, user.id);
    await audit('help.planApplied', created, scopeOf(user, await projectOfCenter(centerId)));
    return { ok: true as const, ...created };
  });
}

const blueprintApplySchema = z.object({
  center: z.object({ title: z.string(), slug: z.string(), purpose: z.string().default(''), description: z.string().default(''), language: languageSchema, languages: z.array(languageSchema).default([]) }).nullable().default(null),
  routing: z.object({ languageStyle: z.enum(HELP_LANGUAGE_STYLES), pageStyle: z.enum(HELP_PAGE_STYLES), searchPath: z.string() }).nullable().default(null),
  domains: z.array(z.object({ host: z.string(), language: languageSchema.nullable().default(null) })).max(10).default([]),
  sections: planSchema.default([]),
});

export async function applyHelpBlueprintAction(projectId: string, centerId: string | null, input: unknown): Promise<{ ok: true; id: string; sections: number; pages: number; domains: number; skipped: string[] } | { error: string }> {
  const user = centerId ? await requireFeature(['help.centers', 'help.claude'], { helpCenter: centerId }, projectId) : await requireFeature(['help.centers', 'help.claude'], projectId);
  const parsed = blueprintApplySchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const sections = planInputs(parsed.data.sections);
  if ('error' in sections) return sections;
  const existing = centerId ? await helpCenterOf(centerId) : null;
  if (centerId && !existing) return { error: 'help.error.missing' };
  if (!existing && !parsed.data.center) return { error: 'help.error.title' };
  const head = parsed.data.center
    ? helpCenterInputSchema.safeParse({
        ...(existing ? { links: existing.config.links, contact: existing.config.contact, texts: existing.texts, enabled: existing.enabled, noindex: existing.noindex, accent: existing.accent } : {}),
        title: parsed.data.center.title,
        slug: parsed.data.center.slug,
        purpose: parsed.data.center.purpose,
        description: parsed.data.center.description,
        language: existing ? existing.language : parsed.data.center.language,
        languages: parsed.data.center.languages,
      })
    : null;
  if (head && !head.success) return { error: firstIssue(head.error) };
  const routing = parsed.data.routing ? helpRoutingInputSchema.safeParse({ ...(existing ? existing.routing : {}), ...parsed.data.routing }) : null;
  if (routing && !routing.success) return { error: firstIssue(routing.error) };
  const hosts: { host: string; language: (typeof HELP_LANGUAGES)[number] | null }[] = [];
  for (const domain of parsed.data.domains) {
    const one = helpDomainInputSchema.safeParse(domain);
    if (!one.success) return { error: firstIssue(one.error) };
    hosts.push({ host: one.data.host, language: one.data.language });
  }
  return guarded(async () => {
    const center = existing ? (head?.success ? await saveHelpCenter(existing.id, head.data) : null) : await createHelpCenter(projectId, head && head.success ? head.data : helpCenterInputSchema.parse({}));
    const id = existing?.id ?? center?.id ?? '';
    if (routing?.success) await saveRouting(id, routing.data);
    const skipped: string[] = [];
    let domains = 0;
    for (const domain of hosts) {
      try {
        await addHelpDomain(id, { host: domain.host, language: domain.language, primary: false });
        domains += 1;
      } catch (error) {
        if (!(error instanceof HelpError)) throw error;
        skipped.push(domain.host);
      }
    }
    const created = sections.length ? await applyHelpPlan(id, sections, user.id) : { sections: 0, pages: 0 };
    await audit('help.blueprintApplied', { centerId: id, created: !existing, domains, ...created }, scopeOf(user, projectId));
    return { ok: true as const, id, ...created, domains, skipped };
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

export async function draftHelpPageAction(centerId: string, pageId: string, input: unknown): Promise<{ draft: HelpDraft; analysisId: string } | { error: string }> {
  const user = await requireFeature('help.claude', { helpCenter: centerId });
  if (!idSchema.safeParse(pageId).success || !(await pageOf(centerId, pageId))) return { error: 'help.error.pageMissing' };
  const parsed = draftInputSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  if (parsed.data.mode === 'improve' && !parsed.data.current.body.trim()) return { error: 'help.claude.error.nothingToImprove' };
  const result = await withRequestFiles(parsed.data.files, { ownerId: user.id, place: 'help', projectId: await projectOfCenter(centerId) }, (files) => draftHelpPage({ centerId, userId: user.id, pageId, language: parsed.data.language, mode: parsed.data.mode, prompt: parsed.data.prompt, reference: parsed.data.reference, current: parsed.data.current, files }));
  if ('error' in result) return { error: result.error };
  await audit('help.drafted', { pageId, mode: parsed.data.mode, analysisId: result.analysisId }, scopeOf(user, await projectOfCenter(centerId)));
  return { draft: result.draft, analysisId: result.analysisId };
}

const writePageSchema = claudeInputSchema.extend({
  title: z.string().trim().min(2, 'help.error.pageTitle').max(160, 'help.error.pageTitle'),
  slug: z.string(),
  sectionId: idSchema.nullable().default(null),
  kind: z.enum(HELP_KINDS).default('guide'),
  path: helpPagePathSchema,
});

export async function writeHelpPageAction(centerId: string, input: unknown): Promise<{ ok: true; id: string; notes: string } | { error: string }> {
  const user = await requireFeature('help.claude', { helpCenter: centerId });
  const parsed = writePageSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  if (!parsed.data.prompt && !parsed.data.reference.trim() && !parsed.data.files.length) return { error: 'help.claude.error.empty' };
  const page = helpPageInputSchema.safeParse({ title: parsed.data.title, slug: parsed.data.slug, sectionId: parsed.data.sectionId, kind: parsed.data.kind, path: parsed.data.path });
  if (!page.success) return { error: firstIssue(page.error) };
  const written = await withRequestFiles(parsed.data.files, { ownerId: user.id, place: 'help', projectId: await projectOfCenter(centerId) }, (files) => writePageDraft({ centerId, userId: user.id, title: parsed.data.title, kind: parsed.data.kind, prompt: parsed.data.prompt, reference: parsed.data.reference, files }));
  if ('error' in written) return { error: written.error };
  return guarded(async () => {
    const saved = await savePage(centerId, null, { ...page.data, title: written.draft.title, summary: written.draft.summary || null, tags: written.draft.tags, body: written.draft.body }, user.id);
    await audit('help.page.written', { slug: saved.slug, title: saved.title, analysisId: written.analysisId }, scopeOf(user, await projectOfCenter(centerId)));
    return { ok: true as const, id: saved.id, notes: written.draft.notes };
  });
}
