import type { EngineFile } from '@/core/files/claude';
import type { HelpKind, HelpLanguage } from '@/core/help/model';
import { centerTextsSchema, extraLanguages, helpConfigSchema, helpLanguagesOf, sectionTextsSchema } from '@/core/help/model';
import type { HelpBlueprint, HelpDraft, PlannedSection } from '@/core/help/plan';
import {
  HELP_BLUEPRINT_JSON_SCHEMA,
  HELP_BLUEPRINT_JSON_SHAPE,
  HELP_DRAFT_JSON_SCHEMA,
  HELP_DRAFT_JSON_SHAPE,
  HELP_PLAN_JSON_SCHEMA,
  HELP_PLAN_JSON_SHAPE,
  HELP_TEXTS_JSON_SCHEMA,
  HELP_TEXTS_JSON_SHAPE,
  blueprintInstruction,
  cleanBlueprint,
  cleanDraft,
  cleanPlan,
  draftInstruction,
  helpBlueprintSchema,
  helpDraftSchema,
  helpPlanSchema,
  helpTextsTranslationSchema,
  planInstruction,
  textsInstruction,
  translateInstruction,
} from '@/core/help/plan';
import { glossaryBlock, glossaryOf } from '@/core/help/glossary';
import { routingOf } from '@/core/help/routing';
import type { HelpTextStatus } from '@/core/help/status';
import { pageSourceHash, runLimited, textSourceHash, textStatus, translationStatus } from '@/core/help/status';
import { resolveChoice } from '@/core/claude/processes';
import { describeError } from '@/core/format/errors';
import { structuredCall } from '@/services/claude/engines';
import { analysisTarget } from '@/services/claude/target';
import { prisma } from '@/services/db/client';
import { projectClaude } from '@/services/settings/project-claude';
import { assistantSettings } from '@/services/settings/settings';
import { languageOf, saveCenterText, saveSectionText, saveTranslationDraft } from './centers';

export const MAX_PROMPT = 4000;
export const MAX_REFERENCE = 60_000;
export const TRANSLATE_CONCURRENCY = 3;

type Failure = { error: string; analysisId?: string };

const TARGET_ERRORS = { noAgent: 'help.claude.error.noAgent', noKey: 'help.claude.error.noKey' };

interface OutlineSource {
  title: string;
  description: string | null;
  purpose?: string | null;
  sections: { id: string; slug: string; title: string }[];
  pages: { slug: string; title: string; kind: string; summary: string | null; sectionId: string | null }[];
}

function outline(center: OutlineSource): string {
  const lines = [`Title: ${center.title}`, ...(center.purpose ? [`Purpose: ${center.purpose}`] : []), ...(center.description ? [`Description: ${center.description}`] : [])];
  const bySection = (sectionId: string | null) => center.pages.filter((page) => page.sectionId === sectionId).map((page) => `  - ${page.slug} (${page.kind}): ${page.title}${page.summary ? ` — ${page.summary}` : ''}`);
  for (const section of center.sections) lines.push(`- Section ${section.slug}: ${section.title}`, ...bySection(section.id));
  const loose = bySection(null);
  if (loose.length) lines.push('- Pages outside sections:', ...loose);
  return lines.join('\n');
}

async function centerOf(centerId: string) {
  return prisma.helpCenter.findUnique({
    where: { id: centerId },
    include: {
      sections: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] },
      pages: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], select: { id: true, slug: true, title: true, kind: true, summary: true, sectionId: true } },
    },
  });
}

async function scopeOf(projectId: string) {
  const settings = await assistantSettings();
  return resolveChoice(settings, await projectClaude(projectId), 'helpCenter');
}

async function record<T>(input: { projectId: string; userId: string; engine: string; model: string; effort: string; language: HelpLanguage; label: string; centerId?: string | null }, run: () => Promise<{ value: T; model: string | undefined; summary: string; text: string }>): Promise<{ value: T; model: string; analysisId: string } | Failure> {
  const row = await prisma.analysis.create({
    data: { projectId: input.projectId, engine: input.engine, model: input.model, trigger: 'manual', kind: 'help', input: { effort: input.effort, language: input.language, label: input.label.slice(0, 200), ...(input.centerId ? { centerId: input.centerId } : {}) }, createdById: input.userId },
  });
  try {
    const outcome = await run();
    const model = outcome.model ?? input.model;
    await prisma.analysis.update({ where: { id: row.id }, data: { status: 'SUCCEEDED', finishedAt: new Date(), model, summary: outcome.summary.slice(0, 500) || null, text: outcome.text } });
    return { value: outcome.value, model, analysisId: row.id };
  } catch (error) {
    const message = describeError(error);
    await prisma.analysis.update({ where: { id: row.id }, data: { status: 'FAILED', finishedAt: new Date(), error: message } });
    return { error: message, analysisId: row.id };
  }
}

export async function planHelpCenter(request: { centerId: string; userId: string; prompt: string; reference: string; files?: readonly EngineFile[] }): Promise<{ sections: PlannedSection[]; summary: string; model: string; analysisId: string } | Failure> {
  const center = await centerOf(request.centerId);
  if (!center) return { error: 'help.error.missing' };
  const target = await analysisTarget(request.userId, TARGET_ERRORS);
  if ('error' in target) return target;
  const scope = await scopeOf(center.projectId);
  const language = languageOf(center.language);
  const mode = center.pages.length ? 'extend' : 'new';
  const blocks = [`<current_help_center>\n${outline(center)}\n</current_help_center>`, `<request>\n${request.prompt}\n</request>`];
  if (request.reference.trim()) blocks.push(`<reference_material>\n${request.reference}\n</reference_material>`);
  const routing = routingOf(center.routing);
  const result = await record({ projectId: center.projectId, centerId: center.id, userId: request.userId, engine: target.engine, model: scope.model, effort: scope.effort, language, label: request.prompt }, async () => {
    const outcome = await structuredCall({ target: target.target, files: request.files, schema: helpPlanSchema, jsonSchema: HELP_PLAN_JSON_SCHEMA, jsonShape: HELP_PLAN_JSON_SHAPE, context: blocks.join('\n\n'), instruction: planInstruction(language, mode), model: scope.model, effort: scope.effort });
    if (!outcome.result) throw new Error(outcome.text.trim().slice(0, 400) || 'Claude returned no plan.');
    const sections = cleanPlan(outcome.result, { sections: new Set(center.sections.map((section) => section.slug)), pages: new Set(center.pages.map((page) => page.slug)), searchPath: routing.searchPath });
    if (!sections.length) throw new Error('Claude proposed no new pages.');
    const text = [outcome.result.summary, '', ...sections.flatMap((section) => [`- **${section.title}**`, ...section.pages.map((page) => `  - ${page.title} (${page.kind})`)])].join('\n').trim();
    return { value: { sections, summary: outcome.result.summary }, model: outcome.model, summary: outcome.result.summary, text };
  });
  if ('error' in result) return result;
  return { ...result.value, model: result.model, analysisId: result.analysisId };
}

export async function blueprintHelpCenter(request: { projectId: string; centerId: string | null; userId: string; prompt: string; reference: string; files?: readonly EngineFile[] }): Promise<{ blueprint: HelpBlueprint; model: string; analysisId: string } | Failure> {
  const center = request.centerId ? await centerOf(request.centerId) : null;
  if (request.centerId && (!center || center.projectId !== request.projectId)) return { error: 'help.error.missing' };
  const target = await analysisTarget(request.userId, TARGET_ERRORS);
  if ('error' in target) return target;
  const scope = await scopeOf(request.projectId);
  const others = await prisma.helpCenter.findMany({ where: { projectId: request.projectId, ...(center ? { id: { not: center.id } } : {}) }, select: { title: true, purpose: true } });
  const blocks: string[] = [];
  if (center) blocks.push(`<current_help_center>\nLanguage: ${center.language}\nOther languages: ${center.languages.join(', ') || '-'}\nSlug: ${center.slug}\n${outline(center)}\n</current_help_center>`);
  if (others.length) blocks.push(`<other_help_centers>\n${others.map((item) => `- ${item.title}${item.purpose ? `: ${item.purpose}` : ''}`).join('\n')}\n</other_help_centers>`);
  blocks.push(`<request>\n${request.prompt}\n</request>`);
  if (request.reference.trim()) blocks.push(`<reference_material>\n${request.reference}\n</reference_material>`);
  const fixed = center ? { language: languageOf(center.language) } : null;
  const result = await record({ projectId: request.projectId, centerId: center?.id ?? null, userId: request.userId, engine: target.engine, model: scope.model, effort: scope.effort, language: fixed?.language ?? 'en', label: request.prompt }, async () => {
    const outcome = await structuredCall({ target: target.target, files: request.files, schema: helpBlueprintSchema, jsonSchema: HELP_BLUEPRINT_JSON_SCHEMA, jsonShape: HELP_BLUEPRINT_JSON_SHAPE, context: blocks.join('\n\n'), instruction: blueprintInstruction(center ? 'existing' : 'new', fixed?.language ?? 'en'), model: scope.model, effort: scope.effort });
    if (!outcome.result) throw new Error(outcome.text.trim().slice(0, 400) || 'Claude returned no blueprint.');
    const blueprint = cleanBlueprint(outcome.result, { sections: new Set(center?.sections.map((section) => section.slug) ?? []), pages: new Set(center?.pages.map((page) => page.slug) ?? []) }, fixed);
    const text = [blueprint.summary, '', `**${blueprint.title}** (${[blueprint.language, ...blueprint.languages].join(', ')})`, ...blueprint.sections.flatMap((section) => [`- **${section.title}**`, ...section.pages.map((page) => `  - ${page.title} (${page.kind})`)])].join('\n').trim();
    return { value: blueprint, model: outcome.model, summary: blueprint.summary || blueprint.title, text };
  });
  if ('error' in result) return result;
  return { blueprint: result.value, model: result.model, analysisId: result.analysisId };
}

export async function draftHelpPage(request: { centerId: string; userId: string; pageId: string | null; language?: HelpLanguage | null; mode: 'write' | 'improve'; prompt: string; reference: string; current: { title: string; summary: string; kind: string; tags: string[]; body: string }; files?: readonly EngineFile[] }): Promise<{ draft: HelpDraft; model: string; analysisId: string } | Failure> {
  const center = await centerOf(request.centerId);
  if (!center) return { error: 'help.error.missing' };
  if (request.pageId && !center.pages.some((page) => page.id === request.pageId)) return { error: 'help.error.pageMissing' };
  const base = languageOf(center.language);
  if (request.language && request.language !== base && !extraLanguages(base, center.languages).includes(request.language)) return { error: 'help.error.language' };
  const target = await analysisTarget(request.userId, TARGET_ERRORS);
  if ('error' in target) return target;
  const scope = await scopeOf(center.projectId);
  const language = request.language ?? base;
  const page = request.current;
  const blocks = [
    `<help_center>\n${outline(center)}\n</help_center>`,
    `<page>\nTitle: ${page.title}\nKind: ${page.kind}\nSummary: ${page.summary || '-'}\nTags: ${page.tags.join(', ') || '-'}\nBody:\n${page.body || '(empty)'}\n</page>`,
  ];
  if (request.prompt.trim()) blocks.push(`<request>\n${request.prompt}\n</request>`);
  if (request.reference.trim()) blocks.push(`<reference_material>\n${request.reference}\n</reference_material>`);
  const result = await record({ projectId: center.projectId, centerId: center.id, userId: request.userId, engine: target.engine, model: scope.model, effort: scope.effort, language, label: `${page.title}: ${request.prompt}` }, async () => {
    const outcome = await structuredCall({ target: target.target, files: request.files, schema: helpDraftSchema, jsonSchema: HELP_DRAFT_JSON_SCHEMA, jsonShape: HELP_DRAFT_JSON_SHAPE, context: blocks.join('\n\n'), instruction: draftInstruction(language, request.mode), model: scope.model, effort: scope.effort });
    if (!outcome.result) throw new Error(outcome.text.trim().slice(0, 400) || 'Claude returned no page.');
    const draft = cleanDraft(outcome.result, page.title);
    if (!draft.body) throw new Error('Claude returned an empty page.');
    return { value: draft, model: outcome.model, summary: draft.notes || draft.title, text: draft.body };
  });
  if ('error' in result) return result;
  return { draft: result.value, model: result.model, analysisId: result.analysisId };
}

export async function translateHelpPage(request: { centerId: string; userId: string; pageId: string; language: HelpLanguage }): Promise<{ draft: HelpDraft; sourceHash: string; model: string; analysisId: string } | Failure> {
  const center = await centerOf(request.centerId);
  if (!center) return { error: 'help.error.missing' };
  const from = languageOf(center.language);
  if (request.language === from || !extraLanguages(from, center.languages).includes(request.language)) return { error: 'help.error.language' };
  const page = await prisma.helpPage.findFirst({ where: { id: request.pageId, centerId: center.id }, select: { title: true, summary: true, kind: true, tags: true, body: true } });
  if (!page) return { error: 'help.error.pageMissing' };
  if (!page.body.trim()) return { error: 'help.claude.error.nothingToTranslate' };
  const target = await analysisTarget(request.userId, TARGET_ERRORS);
  if ('error' in target) return target;
  const scope = await scopeOf(center.projectId);
  const glossary = glossaryBlock(glossaryOf(center.glossary), from, request.language);
  const blocks = [`<help_center>\n${outline(center)}\n</help_center>`, ...(glossary ? [glossary] : []), `<page>\nTitle: ${page.title}\nKind: ${page.kind}\nSummary: ${page.summary || '-'}\nTags: ${page.tags.join(', ') || '-'}\nBody:\n${page.body}\n</page>`];
  const result = await record({ projectId: center.projectId, centerId: center.id, userId: request.userId, engine: target.engine, model: scope.model, effort: scope.effort, language: request.language, label: `${page.title} → ${request.language}` }, async () => {
    const outcome = await structuredCall({ target: target.target, schema: helpDraftSchema, jsonSchema: HELP_DRAFT_JSON_SCHEMA, jsonShape: HELP_DRAFT_JSON_SHAPE, context: blocks.join('\n\n'), instruction: translateInstruction(from, request.language, glossary), model: scope.model, effort: scope.effort });
    if (!outcome.result) throw new Error(outcome.text.trim().slice(0, 400) || 'Claude returned no translation.');
    const draft = cleanDraft(outcome.result, page.title);
    if (!draft.body) throw new Error('Claude returned an empty translation.');
    return { value: draft, model: outcome.model, summary: draft.notes || draft.title, text: draft.body };
  });
  if ('error' in result) return result;
  return { draft: result.value, sourceHash: pageSourceHash(page), model: result.model, analysisId: result.analysisId };
}

async function translateTexts(request: { centerId: string; userId: string; language: HelpLanguage }): Promise<{ analysisId: string } | Failure> {
  const center = await centerOf(request.centerId);
  if (!center) return { error: 'help.error.missing' };
  const from = languageOf(center.language);
  if (request.language === from || !extraLanguages(from, center.languages).includes(request.language)) return { error: 'help.error.language' };
  const target = await analysisTarget(request.userId, TARGET_ERRORS);
  if ('error' in target) return target;
  const scope = await scopeOf(center.projectId);
  const config = helpConfigSchema.parse(center.config ?? {});
  const labels = [...config.links.map((link) => link.label), ...(config.contact ? [config.contact.label] : [])];
  const items = [{ id: 'center', title: center.title, description: center.description ?? '', labels }, ...center.sections.map((section) => ({ id: section.id, title: section.title, description: section.description ?? '', labels: [] as string[] }))];
  const glossary = glossaryBlock(glossaryOf(center.glossary), from, request.language);
  const context = [...(glossary ? [glossary] : []), `<texts>\n${JSON.stringify({ items })}\n</texts>`].join('\n\n');
  const result = await record({ projectId: center.projectId, centerId: center.id, userId: request.userId, engine: target.engine, model: scope.model, effort: scope.effort, language: request.language, label: `${center.title} texts → ${request.language}` }, async () => {
    const outcome = await structuredCall({ target: target.target, schema: helpTextsTranslationSchema, jsonSchema: HELP_TEXTS_JSON_SCHEMA, jsonShape: HELP_TEXTS_JSON_SHAPE, context, instruction: textsInstruction(from, request.language, glossary), model: scope.model, effort: scope.effort });
    if (!outcome.result) throw new Error(outcome.text.trim().slice(0, 400) || 'Claude returned no texts.');
    const answered = new Map(outcome.result.items.map((item) => [item.id, item]));
    const own = answered.get('center');
    if (own?.title.trim()) await saveCenterText(center.id, request.language, { title: own.title.trim(), description: own.description.trim(), labels: own.labels.map((label) => label.trim()) });
    let count = own?.title.trim() ? 1 : 0;
    for (const section of center.sections) {
      const text = answered.get(section.id);
      if (!text?.title.trim()) continue;
      await saveSectionText(center.id, section.id, request.language, { title: text.title.trim(), description: text.description.trim() });
      count += 1;
    }
    if (!count) throw new Error('Claude returned no texts.');
    return { value: count, model: outcome.model, summary: `${count} texts`, text: outcome.result.items.map((item) => `- ${item.title}`).join('\n') };
  });
  if ('error' in result) return result;
  return { analysisId: result.analysisId };
}

export type TranslateItem = { kind: 'page'; pageId: string } | { kind: 'texts' };
export type TranslateOnly = 'missing' | 'outdated' | 'both';

export interface TranslateJobResult {
  item: TranslateItem;
  language: HelpLanguage;
  ok: boolean;
  error?: string;
  analysisId?: string;
}

export async function translateHelpItem(request: { centerId: string; userId: string; item: TranslateItem; language: HelpLanguage; publish: boolean }): Promise<TranslateJobResult> {
  const done = (outcome: { analysisId?: string } | Failure): TranslateJobResult => ('error' in outcome ? { item: request.item, language: request.language, ok: false, error: outcome.error, analysisId: outcome.analysisId } : { item: request.item, language: request.language, ok: true, analysisId: outcome.analysisId });
  if (request.item.kind === 'texts') return done(await translateTexts(request));
  const translated = await translateHelpPage({ centerId: request.centerId, userId: request.userId, pageId: request.item.pageId, language: request.language });
  if ('error' in translated) return done(translated);
  await saveTranslationDraft(request.centerId, request.item.pageId, request.language, { title: translated.draft.title, summary: translated.draft.summary || null, tags: translated.draft.tags, body: translated.draft.body }, translated.sourceHash, request.publish, request.userId);
  return done(translated);
}

function wanted(status: HelpTextStatus, only: TranslateOnly): boolean {
  if (only === 'missing') return status === 'missing';
  if (only === 'outdated') return status === 'outdated';
  return status === 'missing' || status === 'outdated';
}

export async function translationJobs(centerId: string, request: { items: readonly TranslateItem[] | 'all'; languages: readonly HelpLanguage[]; only: TranslateOnly }): Promise<{ item: TranslateItem; language: HelpLanguage }[]> {
  const center = await prisma.helpCenter.findUnique({ where: { id: centerId }, include: { sections: true, pages: { include: { translations: true }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] } } });
  if (!center) return [];
  const base = languageOf(center.language);
  const offered = helpLanguagesOf({ language: base, languages: extraLanguages(base, center.languages) }).filter((code) => code !== base);
  const languages = request.languages.filter((code) => offered.includes(code));
  const items: TranslateItem[] = request.items === 'all' ? [{ kind: 'texts' }, ...center.pages.map((page) => ({ kind: 'page' as const, pageId: page.id }))] : [...request.items];
  const config = helpConfigSchema.parse(center.config ?? {});
  const centerHash = textSourceHash({ title: center.title, description: center.description }, [...config.links.map((link) => link.label), config.contact?.label ?? '']);
  const centerTexts = centerTextsSchema.parse(center.texts ?? {});
  const jobs: { item: TranslateItem; language: HelpLanguage }[] = [];
  for (const language of languages) {
    for (const item of items) {
      if (item.kind === 'texts') {
        const statuses = [textStatus(centerTexts[language], centerHash), ...center.sections.map((section) => textStatus(sectionTextsSchema.parse(section.texts ?? {})[language], textSourceHash({ title: section.title, description: section.description })))];
        if (statuses.some((status) => wanted(status, request.only))) jobs.push({ item, language });
        continue;
      }
      const page = center.pages.find((row) => row.id === item.pageId);
      if (!page || !page.body.trim()) continue;
      const translation = page.translations.find((row) => row.language === language);
      const status = translationStatus({ exists: Boolean(translation), empty: !translation?.body.trim(), live: translation?.published != null, sourceHash: translation?.sourceHash ?? null, currentHash: pageSourceHash(page) });
      if (wanted(status, request.only)) jobs.push({ item, language });
    }
  }
  return jobs;
}

export async function translateHelpBatch(request: { centerId: string; userId: string; items: readonly TranslateItem[] | 'all'; languages: readonly HelpLanguage[]; only: TranslateOnly; publish: boolean }, onDone?: (result: TranslateJobResult) => void): Promise<TranslateJobResult[]> {
  const jobs = await translationJobs(request.centerId, request);
  return runLimited(jobs, TRANSLATE_CONCURRENCY, (job) => translateHelpItem({ centerId: request.centerId, userId: request.userId, item: job.item, language: job.language, publish: request.publish }), onDone ? (result) => onDone(result) : undefined);
}

export async function writePageDraft(request: { centerId: string; userId: string; title: string; kind: HelpKind; prompt: string; reference: string; files?: readonly EngineFile[] }): Promise<{ draft: HelpDraft; analysisId: string } | Failure> {
  const result = await draftHelpPage({ centerId: request.centerId, userId: request.userId, pageId: null, language: null, mode: 'write', prompt: request.prompt, reference: request.reference, files: request.files, current: { title: request.title, summary: '', kind: request.kind, tags: [], body: '' } });
  if ('error' in result) return result;
  return { draft: result.draft, analysisId: result.analysisId };
}
