import type { EngineFile } from '@/core/files/claude';
import type { Access } from '@/core/auth/claims';
import { allows } from '@/core/auth/claims';
import { saidInstead, toldFailure } from '@/core/claude/attempts';
import type { OutputLanguage } from '@/core/claude/prompts';
import { resolveChoice } from '@/core/claude/processes';
import { analysisEngine, languageOf } from '@/core/claude/scopes';
import type { DashboardRange, DashboardSources, WidgetKind, WidgetOf } from '@/core/dashboards/model';
import { MAX_WIDGETS, WIDGET_KINDS, queryDefinitionSchema, widgetAllowed } from '@/core/dashboards/model';
import { DASHBOARD_PLAN_JSON_SCHEMA, DASHBOARD_PLAN_JSON_SHAPE, MAX_PLANNED, currentBoardBlock, dashboardPlanSchema, dropReport, dropSummary, planChanges, planInstruction } from '@/core/dashboards/plan';
import type { PlanQuerySource, PlanSources } from '@/core/dashboards/plan-catalog';
import { planCatalog, planQueryBlock, planSourcesBlock } from '@/core/dashboards/plan-catalog';
import type { CurrentBoard, PlannedBoard, PlannedChange } from '@/core/dashboards/plan-changes';
import { changedSettings, fitQuery, readsAnew } from '@/core/dashboards/plan-settings';
import type { QueryTable } from '@/core/dashboards/query';
import { describeError } from '@/core/format/errors';
import { relationName } from '@/core/metrics/catalog';
import { readyAgentFor } from '@/services/agent/registry';
import { buildContext } from '@/services/claude/context';
import type { StructuredTarget } from '@/services/claude/engines';
import { structuredCall } from '@/services/claude/engines';
import { runWidgetQuery } from '@/services/dashboards/query';
import { prisma } from '@/services/db/client';
import { dialectOf, querySchema } from '@/services/explorer/schema';
import { latestKeys } from '@/services/metrics/store';
import { hiddenFromAssistant } from '@/services/remote/addresses';
import { projectClaude } from '@/services/settings/project-claude';
import { anthropicKey, assistantSettings } from '@/services/settings/settings';
import { changeLines } from '@/shared/i18n/dashboard-plan-text';
import { widgetTitle } from '@/shared/i18n/dashboard-text';
import { translateDynamic } from '@/shared/i18n/translate';

export interface PlanRequest {
  projectId: string;
  userId: string;
  access: Access;
  prompt: string;
  /** The board to change, as it stands in the editor; none for a new board. */
  board: CurrentBoard | null;
  language: OutputLanguage;
  files?: readonly EngineFile[];
}

export interface PlanFailure {
  error: string;
  dropped?: PlannedBoard['dropped'];
  gaps?: string[];
  summary?: string;
  analysisId?: string;
}

export type PlanResult = { board: PlannedBoard; model: string; analysisId: string } | PlanFailure;

const NEW_BOARD: CurrentBoard = { name: '', description: null, range: '6h', widgets: [] };

export async function planSources(projectId: string): Promise<PlanSources> {
  const hidden = [...(await hiddenFromAssistant(projectId))];
  const named = { where: { projectId }, select: { id: true, name: true }, orderBy: { name: 'asc' } } as const;
  const [resources, links, slos, checks, budgets, schedules] = await Promise.all([
    prisma.resource.findMany({ where: { projectId, id: { notIn: hidden } }, select: { id: true, name: true, kind: true }, orderBy: { name: 'asc' } }),
    prisma.relation.findMany({ where: { projectId }, select: { id: true, fromId: true, toId: true, config: true } }),
    prisma.slo.findMany(named),
    prisma.syntheticCheck.findMany(named),
    prisma.costBudget.findMany(named),
    prisma.onCallSchedule.findMany(named),
  ]);
  const keys = await Promise.all(resources.map((resource) => latestKeys(resource.id).catch(() => [] as string[])));
  const names = new Map(resources.map((resource) => [resource.id, resource.name]));
  return {
    resources: resources.map((resource, index) => ({ id: resource.id, name: resource.name, kind: resource.kind, keys: keys[index] })),
    relations: new Map(links.map((link) => [link.id, relationName(link, names)])),
    slos,
    checks,
    budgets,
    schedules,
  };
}

const MAX_QUERY_SOURCES = 6;

export async function planQuerySources(projectId: string): Promise<PlanQuerySource[]> {
  const rows = await prisma.resource.findMany({ where: { projectId, id: { notIn: [...(await hiddenFromAssistant(projectId))] }, kind: { in: ['postgres', 'clickhouse', 'cluster'] } }, select: { id: true, name: true, kind: true, config: true }, orderBy: { name: 'asc' } });
  const candidates = rows
    .map((row) => ({ id: row.id, name: row.name, dialect: dialectOf(row.kind, (row.config as { memberKind?: string } | null)?.memberKind) }))
    .filter((row): row is { id: string; name: string; dialect: NonNullable<typeof row.dialect> } => row.dialect !== null)
    .slice(0, MAX_QUERY_SOURCES);
  return Promise.all(
    candidates.map(async (candidate) => {
      const schema = await querySchema(candidate.id).catch((error: unknown) => ({ error: describeError(error) }));
      return 'error' in schema ? { ...candidate, schema: null, error: translateDynamic('en', schema.error, undefined, schema.error) } : { ...candidate, schema, error: null };
    }),
  );
}

/** The names people see, without the resources Claude is not shown. */
function namedSources(sources: PlanSources): DashboardSources {
  return {
    resources: sources.resources.map(({ id, name, kind }) => ({ id, name, kind })),
    relations: [...sources.relations].map(([id, label]) => ({ id, label })),
    slos: [...sources.slos],
    checks: [...sources.checks],
    budgets: [...sources.budgets],
    schedules: [...sources.schedules],
  };
}

/** The kinds worth telling Claude about: those the person may see and the project has something for. */
function offeredKinds(access: Access, sources: PlanSources): WidgetKind[] {
  const without: Partial<Record<WidgetKind, boolean>> = { slo: !sources.slos.length, check: !sources.checks.length, budget: !sources.budgets.length, oncall: !sources.schedules.length };
  return WIDGET_KINDS.filter((kind) => widgetAllowed(access, kind) && !without[kind]);
}

async function tried(widget: WidgetOf<'query'>, request: PlanRequest, range: DashboardRange): Promise<{ error: string } | { table: QueryTable }> {
  const run = await runWidgetQuery({ projectId: request.projectId, definition: queryDefinitionSchema.parse(widget), range, fresh: true, user: { id: request.userId, access: request.access } }).catch((error: unknown) => ({ error: describeError(error), status: 500 }));
  return 'error' in run ? { error: translateDynamic(request.language, run.error, undefined, run.error) } : { table: run.table };
}

/** Runs every query a change writes or draws anew, fits it to the columns that come back and drops those whose SQL fails. */
async function tryQueries(board: PlannedBoard, request: PlanRequest, range: DashboardRange): Promise<PlannedBoard> {
  const dropped = [...board.dropped];
  const checked = await Promise.all(
    board.changes.map(async (change): Promise<PlannedChange | null> => {
      if (change.action === 'remove' || change.widget.kind !== 'query') return change;
      const settings = change.action === 'add' ? (['kind'] as const) : change.settings;
      if (!settings.length) return change;
      const run = await tried(change.widget, request, range);
      if ('error' in run) {
        if (change.action === 'update' && !readsAnew(settings)) return change;
        dropped.push({ title: change.widget.title, kind: 'query', reason: 'query', detail: run.error.slice(0, 300) });
        return null;
      }
      const widget = fitQuery(change.widget, run.table, settings);
      if (change.action === 'add') return { ...change, widget };
      const left = changedSettings(change.before, widget);
      return left.length || change.place ? { ...change, widget, settings: left } : null;
    }),
  );
  return { ...board, changes: checked.filter((change) => change !== null), dropped };
}

function explain(id: string): string {
  const name = translateDynamic('en', `metricDoc.${id}`, undefined, id);
  const hint = translateDynamic('en', `metricHint.${id}`, undefined, '');
  return hint ? `${name}. ${hint}` : name;
}

function report(board: PlannedBoard, language: OutputLanguage, sources: DashboardSources): string {
  const t = (key: string) => translateDynamic(language, key, undefined, key);
  const lines = [board.summary];
  for (const action of ['add', 'update', 'remove'] as const) {
    const changes = board.changes.filter((change) => change.action === action);
    if (changes.length) lines.push('', `### ${t(`dashboards.plan.action.${action}`)}`, '');
    for (const change of changes) {
      const size = change.action === 'add' ? ` (${change.widget.w}×${change.widget.h})` : '';
      lines.push(`- **${widgetTitle(language, change.action === 'update' ? change.before : change.widget, sources)}**${size}${change.reason ? `: ${change.reason}` : ''}`);
      if (change.action === 'update') for (const line of changeLines(language, change, sources)) lines.push(`  - ${line.label}: ${line.block ? `\`${line.block.replace(/\s+/g, ' ').replace(/`/g, "'").slice(0, 300)}\`` : `${line.before} → ${line.after}`}`);
    }
  }
  if (board.gaps.length) {
    lines.push('', t('dashboards.plan.gaps'), '');
    for (const gap of board.gaps) lines.push(`- ${gap}`);
  }
  return lines.join('\n').trim();
}

function changesNothing(board: PlannedBoard): boolean {
  return !board.changes.length && board.name === null && board.description === null && board.range === null;
}

/** Asks Claude what a request means for a board: the widgets of a new one, or what to add, change and remove on one that stands. */
export async function planDashboard(request: PlanRequest): Promise<PlanResult> {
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
      input: { effort: scope.effort, language, label: request.prompt.slice(0, 200), mode: request.board ? 'change' : 'new' },
      createdById: request.userId,
    },
  });
  try {
    const board = request.board ?? NEW_BOARD;
    const sqlAllowed = allows(request.access, 'resources.explorer.sql') && allows(request.access, 'dashboards.edit.query');
    const [sources, queries] = await Promise.all([planSources(request.projectId), sqlAllowed ? planQuerySources(request.projectId) : Promise.resolve([] as PlanQuerySource[])]);
    const catalog = planCatalog(sources, queries);
    const names = namedSources(sources);
    const blocks = [await buildContext({ projectId: request.projectId, history: false }), planSourcesBlock(sources, explain)];
    if (queries.length) blocks.push(planQueryBlock(queries));
    if (request.board) blocks.push(currentBoardBlock(board, catalog, (widget) => widgetTitle(language, widget, names)));
    blocks.push(`<dashboard_request>\n${request.prompt}\n</dashboard_request>`);
    const outcome = await structuredCall({
      target,
      files: request.files,
      schema: dashboardPlanSchema,
      jsonSchema: DASHBOARD_PLAN_JSON_SCHEMA,
      jsonShape: DASHBOARD_PLAN_JSON_SHAPE,
      context: blocks.join('\n\n'),
      instruction: planInstruction({
        empty: !board.widgets.length,
        fresh: !request.board,
        room: Math.min(MAX_WIDGETS, MAX_PLANNED),
        language,
        sql: catalog.sql.size > 0,
        kinds: offeredKinds(request.access, sources),
      }),
      model: scope.model,
      effort: scope.effort,
    });
    if (!outcome.result) throw new Error(saidInstead(outcome.text) || 'dashboards.plan.error.unread');
    const read = planChanges(outcome.result, catalog, board, { allowed: (kind) => widgetAllowed(request.access, kind), sql: sqlAllowed });
    const planned = await tryQueries(read, request, read.range ?? board.range);
    const model = outcome.model ?? scope.model;
    if (changesNothing(planned) && (planned.dropped.length || !request.board)) {
      await prisma.analysis.update({ where: { id: row.id }, data: { status: 'FAILED', finishedAt: new Date(), model, summary: planned.summary || null, error: dropSummary(planned.dropped), text: dropReport(planned) } });
      return { error: 'dashboards.plan.error.empty', dropped: planned.dropped, gaps: planned.gaps, summary: planned.summary, analysisId: row.id };
    }
    await prisma.analysis.update({ where: { id: row.id }, data: { status: 'SUCCEEDED', finishedAt: new Date(), model, summary: planned.summary || null, text: report(planned, language, names) } });
    return { board: planned, model, analysisId: row.id };
  } catch (error) {
    const message = describeError(error);
    await prisma.analysis.update({ where: { id: row.id }, data: { status: 'FAILED', finishedAt: new Date(), error: message } });
    return { error: toldFailure(error) };
  }
}
