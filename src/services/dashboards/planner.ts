import type { OutputLanguage } from '@/core/claude/prompts';
import { resolveChoice } from '@/core/claude/processes';
import { analysisEngine, languageOf } from '@/core/claude/scopes';
import type { Widget } from '@/core/dashboards/model';
import { MAX_WIDGETS } from '@/core/dashboards/model';
import type { PlanMode, PlanSources, PlannedBoard } from '@/core/dashboards/plan';
import { DASHBOARD_PLAN_JSON_SCHEMA, DASHBOARD_PLAN_JSON_SHAPE, MAX_PLANNED, currentBoardBlock, dashboardPlanSchema, planCatalog, planInstruction, planSourcesBlock, planWidgets } from '@/core/dashboards/plan';
import { describeError } from '@/core/format/errors';
import { relationName } from '@/core/metrics/catalog';
import { readyAgentFor } from '@/services/agent/registry';
import { buildContext } from '@/services/claude/context';
import type { StructuredTarget } from '@/services/claude/engines';
import { structuredCall } from '@/services/claude/engines';
import { prisma } from '@/services/db/client';
import { latestKeys } from '@/services/metrics/store';
import { projectClaude } from '@/services/settings/project-claude';
import { anthropicKey, assistantSettings } from '@/services/settings/settings';
import { translateDynamic } from '@/shared/i18n/translate';

export interface PlanRequest {
  projectId: string;
  userId: string;
  prompt: string;
  mode: PlanMode;
  current: Widget[];
  language: OutputLanguage;
}

export type PlanResult = { board: PlannedBoard; model: string; analysisId: string } | { error: string };

export async function planSources(projectId: string): Promise<PlanSources> {
  const [resources, links, slos, checks, budgets] = await Promise.all([
    prisma.resource.findMany({ where: { projectId }, select: { id: true, name: true, kind: true }, orderBy: { name: 'asc' } }),
    prisma.relation.findMany({ where: { projectId }, select: { id: true, fromId: true, toId: true, config: true } }),
    prisma.slo.findMany({ where: { projectId }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.syntheticCheck.findMany({ where: { projectId }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.costBudget.findMany({ where: { projectId }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
  ]);
  const keys = await Promise.all(resources.map((resource) => latestKeys(resource.id).catch(() => [] as string[])));
  const names = new Map(resources.map((resource) => [resource.id, resource.name]));
  return {
    resources: resources.map((resource, index) => ({ id: resource.id, name: resource.name, kind: resource.kind, keys: keys[index] })),
    relations: new Map(links.map((link) => [link.id, relationName(link, names)])),
    slos,
    checks,
    budgets,
  };
}

function explain(id: string): string {
  const name = translateDynamic('en', `metricDoc.${id}`, undefined, id);
  const hint = translateDynamic('en', `metricHint.${id}`, undefined, '');
  return hint ? `${name}. ${hint}` : name;
}

function report(board: PlannedBoard, language: OutputLanguage): string {
  const lines = [board.summary, ''];
  for (const widget of board.widgets) {
    const title = widget.title || translateDynamic(language, `dashboards.kind.${widget.kind}`, undefined, widget.kind);
    lines.push(`- **${title}** (${widget.w}×${widget.h})${board.notes[widget.id] ? `: ${board.notes[widget.id]}` : ''}`);
  }
  if (board.gaps.length) {
    lines.push('', translateDynamic(language, 'dashboards.plan.gaps', undefined, 'Gaps'));
    for (const gap of board.gaps) lines.push(`- ${gap}`);
  }
  return lines.join('\n').trim();
}

export async function planDashboard(request: PlanRequest): Promise<PlanResult> {
  const room = request.mode === 'append' ? MAX_WIDGETS - request.current.length : MAX_WIDGETS;
  if (room <= 0) return { error: 'dashboards.plan.error.full' };
  const settings = await assistantSettings();
  const engine = analysisEngine(settings, 'manual');
  const scope = resolveChoice(settings, await projectClaude(request.projectId), 'dashboards');
  const language = languageOf(settings, 'manual', request.language);
  let target: StructuredTarget;
  if (engine === 'claude-code') target = { engine: 'claude-code' };
  else if (engine === 'agent') {
    const agent = await readyAgentFor(request.userId);
    if (!agent) return { error: 'dashboards.plan.error.noAgent' };
    target = { engine: 'agent', agentId: agent.id, machine: agent.name };
  } else {
    const { key } = await anthropicKey();
    if (!key) return { error: 'dashboards.plan.error.noKey' };
    target = { engine: 'api', apiKey: key, fallbacks: settings.fallbacks };
  }
  const row = await prisma.analysis.create({
    data: {
      projectId: request.projectId,
      engine,
      model: scope.model,
      trigger: 'manual',
      kind: 'dashboard',
      input: { effort: scope.effort, language, label: request.prompt.slice(0, 200), mode: request.mode },
      createdById: request.userId,
    },
  });
  try {
    const sources = await planSources(request.projectId);
    const blocks = [await buildContext({ projectId: request.projectId, history: false }), planSourcesBlock(sources, explain)];
    if (request.mode === 'append' && request.current.length) blocks.push(currentBoardBlock(request.current));
    blocks.push(`<dashboard_request>\n${request.prompt}\n</dashboard_request>`);
    const outcome = await structuredCall({
      target,
      schema: dashboardPlanSchema,
      jsonSchema: DASHBOARD_PLAN_JSON_SCHEMA,
      jsonShape: DASHBOARD_PLAN_JSON_SHAPE,
      context: blocks.join('\n\n'),
      instruction: planInstruction(request.mode, Math.min(room, MAX_PLANNED), language),
      model: scope.model,
      effort: scope.effort,
    });
    if (!outcome.result) throw new Error(outcome.text.trim().slice(0, 400) || 'Claude returned no dashboard.');
    const board = planWidgets(outcome.result, planCatalog(sources), request.mode === 'append' ? request.current : [], room);
    const model = outcome.model ?? scope.model;
    if (!board.widgets.length) {
      await prisma.analysis.update({ where: { id: row.id }, data: { status: 'FAILED', finishedAt: new Date(), model, error: 'No proposed widget matched the project’s sources.' } });
      return { error: 'dashboards.plan.error.empty' };
    }
    await prisma.analysis.update({ where: { id: row.id }, data: { status: 'SUCCEEDED', finishedAt: new Date(), model, summary: board.summary || null, text: report(board, language) } });
    return { board, model, analysisId: row.id };
  } catch (error) {
    const message = describeError(error);
    await prisma.analysis.update({ where: { id: row.id }, data: { status: 'FAILED', finishedAt: new Date(), error: message } });
    return { error: message };
  }
}
