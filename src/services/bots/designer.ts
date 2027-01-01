import type { BotDraft, DraftRequest, DraftSubject } from '@/core/bots/draft';
import { BOT_DRAFT_JSON_SCHEMA, BOT_DRAFT_JSON_SHAPE, botDraftSchema, cleanDraft, draftContext, draftInstruction } from '@/core/bots/draft';
import type { BotDesign, DesignArea, DesignSubject } from '@/core/bots/design';
import { BOT_DESIGN_JSON_SCHEMA, BOT_DESIGN_JSON_SHAPE, botDesignSchema, cleanDesign, designContext, designInstruction } from '@/core/bots/design';
import { saidInstead } from '@/core/claude/attempts';
import { analysisEngine } from '@/core/claude/scopes';
import { readyAgentFor } from '@/services/agent/registry';
import type { EngineFile } from '@/core/files/claude';
import type { StructuredTarget } from '@/services/claude/engines';
import { structuredCall } from '@/services/claude/engines';
import { prisma } from '@/services/db/client';
import { anthropicKey, assistantSettings } from '@/services/settings/settings';
import { botById, botKnowledge } from './repo';

type Failure = { error: string };

export async function targetFor(userId: string): Promise<{ target: StructuredTarget } | Failure> {
  const settings = await assistantSettings();
  const engine = analysisEngine(settings, 'manual');
  if (engine === 'claude-code') return { target: { engine: 'claude-code' } };
  if (engine === 'agent') {
    const agent = await readyAgentFor(userId);
    if (!agent) return { error: 'bots.design.error.noAgent' };
    return { target: { engine: 'agent', agentId: agent.id, machine: agent.name } };
  }
  const { key } = await anthropicKey();
  if (!key) return { error: 'bots.design.error.noKey' };
  return { target: { engine: 'api', apiKey: key, fallbacks: settings.fallbacks } };
}

export async function designSubject(botId: string): Promise<DesignSubject | null> {
  const bot = await botById(botId);
  if (!bot) return null;
  const [knowledge, channels] = await Promise.all([botKnowledge(botId), prisma.botChannel.findMany({ where: { botId }, select: { provider: true } })]);
  return {
    name: bot.name,
    description: bot.description,
    audience: bot.audience,
    config: bot.config,
    knowledge: knowledge.map((entry) => ({ title: entry.title, content: entry.content })),
    channels: [...new Set(channels.map((channel) => channel.provider))],
  };
}

export async function designBot(request: { botId: string; userId: string; prompt: string; reference: string; areas: readonly DesignArea[]; files?: readonly EngineFile[] }): Promise<{ design: BotDesign; current: DesignSubject; model: string } | Failure> {
  const subject = await designSubject(request.botId);
  if (!subject) return { error: 'bots.error.missing' };
  const target = await targetFor(request.userId);
  if ('error' in target) return target;
  const settings = await assistantSettings();
  const scope = settings.analysis;
  const blocks = [designContext(subject), `<request>\n${request.prompt}\n</request>`];
  if (request.reference.trim()) blocks.push(`<reference_material>\n${request.reference}\n</reference_material>`);
  const outcome = await structuredCall({ target: target.target, files: request.files, schema: botDesignSchema, jsonSchema: BOT_DESIGN_JSON_SCHEMA, jsonShape: BOT_DESIGN_JSON_SHAPE, context: blocks.join('\n\n'), instruction: designInstruction(request.areas, subject.audience), model: scope.model, effort: scope.effort });
  if (!outcome.result) return { error: saidInstead(outcome.text) || 'Claude returned no settings.' };
  return { design: cleanDesign(outcome.result, subject, request.areas), current: subject, model: outcome.model ?? scope.model };
}

export async function designProblem(userId: string): Promise<string | null> {
  const target = await targetFor(userId);
  return 'error' in target ? target.error : null;
}

export async function draftSubject(withProjects: boolean): Promise<DraftSubject> {
  const [projects, bots] = await Promise.all([
    withProjects ? prisma.project.findMany({ orderBy: { name: 'asc' }, take: 200, select: { slug: true, name: true, statusPage: { select: { enabled: true } }, helpCenters: { where: { enabled: true }, select: { id: true }, take: 1 } } }) : [],
    prisma.bot.findMany({ select: { name: true }, orderBy: { name: 'asc' } }),
  ]);
  return {
    projects: projects.map((project) => ({ slug: project.slug, name: project.name, statusPage: Boolean(project.statusPage?.enabled), helpCenter: project.helpCenters.length > 0 })),
    names: bots.map((bot) => bot.name),
  };
}

export async function draftBot(request: DraftRequest & { userId: string; withProjects: boolean; fallbackName: string; files?: readonly EngineFile[] }): Promise<{ draft: BotDraft; model: string } | Failure> {
  const [target, subject, settings] = await Promise.all([targetFor(request.userId), draftSubject(request.withProjects), assistantSettings()]);
  if ('error' in target) return target;
  const scope = settings.analysis;
  const current = request.current ? cleanDraft(request.current, { ...subject, names: [] }, request.fallbackName) : null;
  const outcome = await structuredCall({ target: target.target, files: request.files, schema: botDraftSchema, jsonSchema: BOT_DRAFT_JSON_SCHEMA, jsonShape: BOT_DRAFT_JSON_SHAPE, context: draftContext(subject, { ...request, current }), instruction: draftInstruction(current !== null), model: scope.model, effort: scope.effort });
  if (!outcome.result) return { error: saidInstead(outcome.text) || 'Claude returned no settings.' };
  return { draft: cleanDraft(outcome.result, subject, request.fallbackName), model: outcome.model ?? scope.model };
}
