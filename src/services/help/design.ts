import type { Prisma } from '@prisma/client';
import { saidInstead, toldFailure } from '@/core/claude/attempts';
import type { EngineFile } from '@/core/files/claude';
import type { HelpDesignDraft } from '@/core/help-design/claude';
import { HELP_DESIGN_JSON_SCHEMA, HELP_DESIGN_JSON_SHAPE, cleanDesignDraft, designContext, designInstruction, helpDesignDraftSchema } from '@/core/help-design/claude';
import type { Design } from '@/core/help-design/model';
import { parseDesign } from '@/core/help-design/model';
import { presetOf } from '@/core/help-design/presets';
import { choosePreset, prepareDesign } from '@/core/help-design/studio';
import type { HelpIcon, HelpKind, HelpLanguage } from '@/core/help/model';
import { HELP_ICONS, HELP_KINDS, centerTextsSchema, extraLanguages, helpConfigSchema, helpLanguagesOf, sectionTextsSchema } from '@/core/help/model';
import { pagePathOf } from '@/core/help/routing';
import { resolveChoice } from '@/core/claude/processes';
import { describeError } from '@/core/format/errors';
import { structuredCall } from '@/services/claude/engines';
import { analysisTarget } from '@/services/claude/target';
import { prisma } from '@/services/db/client';
import { projectClaude } from '@/services/settings/project-claude';
import { assistantSettings } from '@/services/settings/settings';
import { HelpError, languageOf } from './centers';
import type { PublicHelp, PublicHelpPage, PublicHelpSection } from './public';
import { forgetHelp, helpUrl, languageCode, routeCenterOf } from './public';

export interface HelpDesignState {
  design: Design;
  stored: boolean;
}

export interface DesignPreviewArticle {
  page: PublicHelpPage;
  body: string;
  section: PublicHelpSection | null;
  previous: PublicHelpPage | null;
  next: PublicHelpPage | null;
}

export interface DesignPreview {
  help: PublicHelp;
  article: DesignPreviewArticle | null;
}

export interface HelpStudioData {
  design: Design;
  stored: boolean;
  previews: Partial<Record<HelpLanguage, DesignPreview>>;
}

const TARGET_ERRORS = { noAgent: 'help.claude.error.noAgent', noKey: 'help.claude.error.noKey' };

function storedOf(value: unknown): boolean {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length);
}

async function rowOf(centerId: string) {
  const row = await prisma.helpCenter.findUnique({ where: { id: centerId }, select: { id: true, slug: true, projectId: true, accent: true, design: true } });
  if (!row) throw new HelpError('help.error.missing');
  return row;
}

export async function helpDesignOf(centerId: string): Promise<HelpDesignState> {
  const row = await rowOf(centerId);
  return { design: parseDesign(row.design, row.accent), stored: storedOf(row.design) };
}

async function store(centerId: string, value: Design | null): Promise<{ slug: string; projectId: string; design: Design }> {
  const row = await rowOf(centerId);
  await prisma.helpCenter.update({ where: { id: centerId }, data: { design: (value ?? {}) as unknown as Prisma.InputJsonObject } });
  forgetHelp(row.slug);
  return { slug: row.slug, projectId: row.projectId, design: value ?? parseDesign({}, row.accent) };
}

export async function saveHelpDesign(centerId: string, input: unknown): Promise<{ slug: string; projectId: string; design: Design }> {
  const prepared = prepareDesign(input);
  if ('error' in prepared) throw new HelpError(prepared.error);
  return store(centerId, prepared.design);
}

export async function resetHelpDesign(centerId: string): Promise<{ slug: string; projectId: string; design: Design }> {
  return store(centerId, null);
}

export async function applyHelpPreset(centerId: string, presetId: string, keepBlocks: boolean): Promise<{ slug: string; projectId: string; design: Design }> {
  if (presetOf(presetId).id !== presetId) throw new HelpError('help.design.error.preset');
  const row = await rowOf(centerId);
  return store(centerId, choosePreset(parseDesign(row.design, row.accent), presetId, row.accent, keepBlocks));
}

async function record<T>(input: { projectId: string; centerId: string; userId: string; engine: string; model: string; effort: string; language: HelpLanguage; label: string }, run: () => Promise<{ value: T; model: string | undefined; summary: string; text: string }>): Promise<{ value: T; model: string; analysisId: string } | { error: string; analysisId?: string }> {
  const row = await prisma.analysis.create({
    data: { projectId: input.projectId, engine: input.engine, model: input.model, trigger: 'manual', kind: 'help', input: { effort: input.effort, language: input.language, label: input.label.slice(0, 200), centerId: input.centerId, design: true }, createdById: input.userId },
  });
  try {
    const outcome = await run();
    const model = outcome.model ?? input.model;
    await prisma.analysis.update({ where: { id: row.id }, data: { status: 'SUCCEEDED', finishedAt: new Date(), model, summary: outcome.summary.slice(0, 500) || null, text: outcome.text } });
    return { value: outcome.value, model, analysisId: row.id };
  } catch (error) {
    const message = describeError(error);
    await prisma.analysis.update({ where: { id: row.id }, data: { status: 'FAILED', finishedAt: new Date(), error: message } });
    return { error: toldFailure(error), analysisId: row.id };
  }
}

export async function designHelpWithClaude(request: { centerId: string; userId: string; prompt: string; current: Design | null; files?: readonly EngineFile[] }): Promise<{ design: Design; summary: string; model: string; analysisId: string; projectId: string } | { error: string; analysisId?: string }> {
  const center = await prisma.helpCenter.findUnique({
    where: { id: request.centerId },
    include: { sections: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], select: { slug: true, title: true } }, _count: { select: { pages: true } } },
  });
  if (!center) return { error: 'help.error.missing' };
  const target = await analysisTarget(request.userId, TARGET_ERRORS);
  if ('error' in target) return target;
  const scope = resolveChoice(await assistantSettings(), await projectClaude(center.projectId), 'helpCenter');
  const language = languageOf(center.language);
  const languages = extraLanguages(language, center.languages);
  const subject = { title: center.title, description: center.description, purpose: center.purpose, language, languages, sections: center.sections, pages: center._count.pages };
  const base = request.current ?? parseDesign(center.design, center.accent);
  const context = [designContext(subject, request.current), `<request>\n${request.prompt}\n</request>`].join('\n\n');
  const result = await record({ projectId: center.projectId, centerId: center.id, userId: request.userId, engine: target.engine, model: scope.model, effort: scope.effort, language, label: request.prompt }, async () => {
    const outcome = await structuredCall({ target: target.target, files: request.files, schema: helpDesignDraftSchema, jsonSchema: HELP_DESIGN_JSON_SCHEMA, jsonShape: HELP_DESIGN_JSON_SHAPE, context, instruction: designInstruction(subject, request.current !== null), model: scope.model, effort: scope.effort });
    const draft = outcome.result as HelpDesignDraft | null;
    if (!draft) throw new Error(saidInstead(outcome.text) || 'Claude returned no design.');
    const design = cleanDesignDraft(draft, { base: request.current ?? base, language, languages, sections: center.sections.map((section) => section.slug) });
    const text = [draft.summary, '', `mode: ${design.mode}, font: ${design.font}/${design.headingFont}, radius: ${design.radius}, accent: ${design.light.accent}`, `blocks: ${design.blocks.map((block) => block.type).join(', ')}`].join('\n').trim();
    return { value: { design, summary: draft.summary }, model: outcome.model, summary: draft.summary || 'Help center design', text };
  });
  if ('error' in result) return result;
  return { design: result.value.design, summary: result.value.summary, model: result.model, analysisId: result.analysisId, projectId: center.projectId };
}

function kindOf(value: string): HelpKind {
  return (HELP_KINDS as readonly string[]).includes(value) ? (value as HelpKind) : 'guide';
}

function iconOf(value: string | null): HelpIcon | null {
  return value && (HELP_ICONS as readonly string[]).includes(value) ? (value as HelpIcon) : null;
}

export async function designPreviewsOf(centerId: string, design: Design | null = null): Promise<Partial<Record<HelpLanguage, DesignPreview>>> {
  const row = await prisma.helpCenter.findUnique({
    where: { id: centerId },
    include: {
      domains: { orderBy: [{ primary: 'desc' }, { createdAt: 'asc' }] },
      sections: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] },
      pages: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], include: { translations: true } },
    },
  });
  if (!row) return {};
  const defaultLanguage = languageOf(row.language);
  const offered = helpLanguagesOf({ language: defaultLanguage, languages: extraLanguages(defaultLanguage, row.languages) });
  const route = routeCenterOf(row);
  const shown = design ?? parseDesign(row.design, row.accent);
  const config = helpConfigSchema.parse(row.config ?? {});
  const allTexts = centerTextsSchema.parse(row.texts ?? {});
  const sectionSlugs = new Map(row.sections.map((section) => [section.id, section.slug]));
  const out: Partial<Record<HelpLanguage, DesignPreview>> = {};
  for (const language of offered) {
    const local = language === defaultLanguage ? null : allTexts[language];
    const bodies = new Map<string, string>();
    const pages: PublicHelpPage[] = [];
    for (const page of row.pages) {
      const translation = language === defaultLanguage ? null : page.translations.find((item) => languageCode(item.language) === language && item.title.trim());
      const source = translation ?? page;
      if (!source.body.trim() && page.published === null) continue;
      bodies.set(page.slug, source.body);
      pages.push({
        slug: page.slug,
        title: source.title,
        summary: source.summary,
        kind: kindOf(page.kind),
        tags: [...source.tags],
        sectionId: page.sectionId,
        section: page.sectionId ? (sectionSlugs.get(page.sectionId) ?? null) : null,
        path: pagePathOf(route, page.slug, language),
        publishedAt: (page.publishedAt ?? page.updatedAt).getTime(),
        language: translation ? language : defaultLanguage,
        languages: offered.filter((code) => code === defaultLanguage || page.translations.some((item) => languageCode(item.language) === code)),
      });
    }
    const sections: PublicHelpSection[] = row.sections
      .map((section) => {
        const text = language === defaultLanguage ? null : sectionTextsSchema.parse(section.texts ?? {})[language];
        return { id: section.id, slug: section.slug, title: text?.title || section.title, description: text?.title || text?.description ? text.description || null : section.description, icon: iconOf(section.icon), pages: pages.filter((page) => page.sectionId === section.id) };
      })
      .filter((section) => section.pages.length);
    const known = new Set(sections.map((section) => section.id));
    const loose = pages.filter((page) => !page.sectionId || !known.has(page.sectionId));
    const help: PublicHelp = {
      id: row.id,
      projectId: row.projectId,
      slug: row.slug,
      title: local?.title || row.title,
      description: local?.title || local?.description ? local.description || null : row.description,
      purpose: row.purpose,
      language,
      defaultLanguage,
      languages: offered,
      prefix: language === defaultLanguage ? null : language,
      noindex: row.noindex,
      domains: route.domains,
      accent: row.accent,
      config: {
        links: config.links.map((link, at) => ({ ...link, label: local?.links[at] || link.label })),
        contact: config.contact ? { ...config.contact, label: local?.contact || config.contact.label } : null,
      },
      sections,
      loose,
      updatedAt: pages.reduce((latest, page) => Math.max(latest, page.publishedAt), 0) || null,
      url: helpUrl(route, { kind: 'home' }, language),
      route,
      design: shown,
    };
    const order = [...sections.flatMap((section) => section.pages), ...loose];
    const at = order.findIndex((page) => (bodies.get(page.slug) ?? '').trim());
    out[language] = {
      help,
      article:
        at >= 0
          ? { page: order[at], body: bodies.get(order[at].slug) ?? '', section: sections.find((section) => section.id === order[at].sectionId) ?? null, previous: at > 0 ? order[at - 1] : null, next: at < order.length - 1 ? order[at + 1] : null }
          : null,
    };
  }
  return out;
}

export async function helpStudioOf(centerId: string): Promise<HelpStudioData> {
  const state = await helpDesignOf(centerId);
  return { design: state.design, stored: state.stored, previews: await designPreviewsOf(centerId, state.design) };
}
