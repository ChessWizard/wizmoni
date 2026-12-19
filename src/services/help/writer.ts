import type { HelpLanguage } from '@/core/help/model';
import type { HelpDraft, PlannedSection } from '@/core/help/plan';
import { HELP_DRAFT_JSON_SCHEMA, HELP_DRAFT_JSON_SHAPE, HELP_PLAN_JSON_SCHEMA, HELP_PLAN_JSON_SHAPE, cleanDraft, cleanPlan, draftInstruction, helpDraftSchema, helpPlanSchema, planInstruction, translateInstruction } from '@/core/help/plan';
import { extraLanguages } from '@/core/help/model';
import { resolveChoice } from '@/core/claude/processes';
import { analysisEngine } from '@/core/claude/scopes';
import { describeError } from '@/core/format/errors';
import { readyAgentFor } from '@/services/agent/registry';
import type { StructuredTarget } from '@/services/claude/engines';
import { structuredCall } from '@/services/claude/engines';
import { prisma } from '@/services/db/client';
import { projectClaude } from '@/services/settings/project-claude';
import { anthropicKey, assistantSettings } from '@/services/settings/settings';
import { languageOf } from './centers';

export const MAX_PROMPT = 4000;
export const MAX_REFERENCE = 60_000;

type Failure = { error: string; analysisId?: string };

async function targetFor(userId: string): Promise<{ target: StructuredTarget; engine: string } | Failure> {
  const settings = await assistantSettings();
  const engine = analysisEngine(settings, 'manual');
  if (engine === 'claude-code') return { target: { engine: 'claude-code' }, engine };
  if (engine === 'agent') {
    const agent = await readyAgentFor(userId);
    if (!agent) return { error: 'help.claude.error.noAgent' };
    return { target: { engine: 'agent', agentId: agent.id, machine: agent.name }, engine };
  }
  const { key } = await anthropicKey();
  if (!key) return { error: 'help.claude.error.noKey' };
  return { target: { engine: 'api', apiKey: key, fallbacks: settings.fallbacks }, engine };
}

function outline(center: { title: string; description: string | null; sections: { id: string; slug: string; title: string }[]; pages: { slug: string; title: string; kind: string; summary: string | null; sectionId: string | null }[] }): string {
  const lines = [`Title: ${center.title}`, ...(center.description ? [`Description: ${center.description}`] : [])];
  const bySection = (sectionId: string | null) => center.pages.filter((page) => page.sectionId === sectionId).map((page) => `  - ${page.slug} (${page.kind}): ${page.title}${page.summary ? ` — ${page.summary}` : ''}`);
  for (const section of center.sections) lines.push(`- Section ${section.slug}: ${section.title}`, ...bySection(section.id));
  const loose = bySection(null);
  if (loose.length) lines.push('- Pages outside sections:', ...loose);
  return lines.join('\n');
}

async function centerOf(projectId: string) {
  return prisma.helpCenter.findUnique({
    where: { projectId },
    include: {
      sections: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], select: { id: true, slug: true, title: true } },
      pages: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], select: { id: true, slug: true, title: true, kind: true, summary: true, sectionId: true } },
    },
  });
}

async function record<T>(input: { projectId: string; userId: string; engine: string; model: string; effort: string; language: HelpLanguage; label: string }, run: () => Promise<{ value: T; model: string | undefined; summary: string; text: string }>): Promise<({ value: T; model: string; analysisId: string }) | Failure> {
  const row = await prisma.analysis.create({
    data: { projectId: input.projectId, engine: input.engine, model: input.model, trigger: 'manual', kind: 'help', input: { effort: input.effort, language: input.language, label: input.label.slice(0, 200) }, createdById: input.userId },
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

export async function planHelpCenter(request: { projectId: string; userId: string; prompt: string; reference: string }): Promise<{ sections: PlannedSection[]; summary: string; model: string; analysisId: string } | Failure> {
  const center = await centerOf(request.projectId);
  if (!center) return { error: 'help.error.missing' };
  const target = await targetFor(request.userId);
  if ('error' in target) return target;
  const settings = await assistantSettings();
  const scope = resolveChoice(settings, await projectClaude(request.projectId), 'helpCenter');
  const language = languageOf(center.language);
  const mode = center.pages.length ? 'extend' : 'new';
  const blocks = [`<current_help_center>\n${outline(center)}\n</current_help_center>`, `<request>\n${request.prompt}\n</request>`];
  if (request.reference.trim()) blocks.push(`<reference_material>\n${request.reference}\n</reference_material>`);
  const result = await record({ projectId: request.projectId, userId: request.userId, engine: target.engine, model: scope.model, effort: scope.effort, language, label: request.prompt }, async () => {
    const outcome = await structuredCall({ target: target.target, schema: helpPlanSchema, jsonSchema: HELP_PLAN_JSON_SCHEMA, jsonShape: HELP_PLAN_JSON_SHAPE, context: blocks.join('\n\n'), instruction: planInstruction(language, mode), model: scope.model, effort: scope.effort });
    if (!outcome.result) throw new Error(outcome.text.trim().slice(0, 400) || 'Claude returned no plan.');
    const sections = cleanPlan(outcome.result, { sections: new Set(center.sections.map((section) => section.slug)), pages: new Set(center.pages.map((page) => page.slug)) });
    if (!sections.length) throw new Error('Claude proposed no new pages.');
    const text = [outcome.result.summary, '', ...sections.flatMap((section) => [`- **${section.title}**`, ...section.pages.map((page) => `  - ${page.title} (${page.kind})`)])].join('\n').trim();
    return { value: { sections, summary: outcome.result.summary }, model: outcome.model, summary: outcome.result.summary, text };
  });
  if ('error' in result) return result;
  return { ...result.value, model: result.model, analysisId: result.analysisId };
}

export async function draftHelpPage(request: { projectId: string; userId: string; pageId: string; language?: HelpLanguage | null; mode: 'write' | 'improve'; prompt: string; reference: string; current: { title: string; summary: string; kind: string; tags: string[]; body: string } }): Promise<{ draft: HelpDraft; model: string; analysisId: string } | Failure> {
  const center = await centerOf(request.projectId);
  if (!center) return { error: 'help.error.missing' };
  if (!center.pages.some((page) => page.id === request.pageId)) return { error: 'help.error.pageMissing' };
  const base = languageOf(center.language);
  if (request.language && request.language !== base && !extraLanguages(base, center.languages).includes(request.language)) return { error: 'help.error.language' };
  const target = await targetFor(request.userId);
  if ('error' in target) return target;
  const settings = await assistantSettings();
  const scope = resolveChoice(settings, await projectClaude(request.projectId), 'helpCenter');
  const language = request.language ?? base;
  const page = request.current;
  const blocks = [
    `<help_center>\n${outline(center)}\n</help_center>`,
    `<page>\nTitle: ${page.title}\nKind: ${page.kind}\nSummary: ${page.summary || '-'}\nTags: ${page.tags.join(', ') || '-'}\nBody:\n${page.body || '(empty)'}\n</page>`,
  ];
  if (request.prompt.trim()) blocks.push(`<request>\n${request.prompt}\n</request>`);
  if (request.reference.trim()) blocks.push(`<reference_material>\n${request.reference}\n</reference_material>`);
  const result = await record({ projectId: request.projectId, userId: request.userId, engine: target.engine, model: scope.model, effort: scope.effort, language, label: `${page.title}: ${request.prompt}` }, async () => {
    const outcome = await structuredCall({ target: target.target, schema: helpDraftSchema, jsonSchema: HELP_DRAFT_JSON_SCHEMA, jsonShape: HELP_DRAFT_JSON_SHAPE, context: blocks.join('\n\n'), instruction: draftInstruction(language, request.mode), model: scope.model, effort: scope.effort });
    if (!outcome.result) throw new Error(outcome.text.trim().slice(0, 400) || 'Claude returned no page.');
    const draft = cleanDraft(outcome.result, page.title);
    if (!draft.body) throw new Error('Claude returned an empty page.');
    return { value: draft, model: outcome.model, summary: draft.notes || draft.title, text: draft.body };
  });
  if ('error' in result) return result;
  return { draft: result.value, model: result.model, analysisId: result.analysisId };
}

export async function translateHelpPage(request: { projectId: string; userId: string; pageId: string; language: HelpLanguage }): Promise<{ draft: HelpDraft; model: string; analysisId: string } | Failure> {
  const center = await centerOf(request.projectId);
  if (!center) return { error: 'help.error.missing' };
  const from = languageOf(center.language);
  if (request.language === from || !extraLanguages(from, center.languages).includes(request.language)) return { error: 'help.error.language' };
  const page = await prisma.helpPage.findFirst({ where: { id: request.pageId, centerId: center.id }, select: { title: true, summary: true, kind: true, tags: true, body: true } });
  if (!page) return { error: 'help.error.pageMissing' };
  if (!page.body.trim()) return { error: 'help.claude.error.nothingToTranslate' };
  const target = await targetFor(request.userId);
  if ('error' in target) return target;
  const settings = await assistantSettings();
  const scope = resolveChoice(settings, await projectClaude(request.projectId), 'helpCenter');
  const blocks = [`<help_center>\n${outline(center)}\n</help_center>`, `<page>\nTitle: ${page.title}\nKind: ${page.kind}\nSummary: ${page.summary || '-'}\nTags: ${page.tags.join(', ') || '-'}\nBody:\n${page.body}\n</page>`];
  const result = await record({ projectId: request.projectId, userId: request.userId, engine: target.engine, model: scope.model, effort: scope.effort, language: request.language, label: `${page.title} → ${request.language}` }, async () => {
    const outcome = await structuredCall({ target: target.target, schema: helpDraftSchema, jsonSchema: HELP_DRAFT_JSON_SCHEMA, jsonShape: HELP_DRAFT_JSON_SHAPE, context: blocks.join('\n\n'), instruction: translateInstruction(from, request.language), model: scope.model, effort: scope.effort });
    if (!outcome.result) throw new Error(outcome.text.trim().slice(0, 400) || 'Claude returned no translation.');
    const draft = cleanDraft(outcome.result, page.title);
    if (!draft.body) throw new Error('Claude returned an empty translation.');
    return { value: draft, model: outcome.model, summary: draft.notes || draft.title, text: draft.body };
  });
  if ('error' in result) return result;
  return { draft: result.value, model: result.model, analysisId: result.analysisId };
}
