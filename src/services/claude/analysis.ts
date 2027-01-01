import type { Severity } from '@prisma/client';
import { placeholderInstruction, renderResult } from '@/core/claude/playbook';
import type { AnalysisTrigger } from '@/core/claude/scopes';
import { processOfTrigger, resolveChoice } from '@/core/claude/processes';
import { analysisEngine, languageOf, scopeOf } from '@/core/claude/scopes';
import type { AnalysisKind, Effort, OutputLanguage, Risk } from '@/core/claude/prompts';
import { ANALYSIS_INSTRUCTION, CAPACITY_INSTRUCTION, HISTORY_INSTRUCTION, REVIEW_INSTRUCTION, SECURITY_INSTRUCTION, SYSTEM_INSTRUCTION, followUpInstruction, isOutputLanguage, languageInstruction, riskRank } from '@/core/claude/prompts';
import type { EngineFile } from '@/core/files/claude';
import { limitsOf } from '@/core/claude/limits';
import { keptFiles } from '@/core/files/claude';
import { describeError } from '@/core/format/errors';
import { severityRank } from '@/core/rules/types';
import type { SecuritySubject } from '@/core/security/subjects';
import { readyAgentFor } from '@/services/agent/registry';
import { prisma } from '@/services/db/client';
import { attachFiles, engineFiles, filesOfAnalyses } from '@/services/files/store';
import { onFinding } from '@/services/insights/findings';
import { notify } from '@/services/notifications/notify';
import { hiddenFromAssistant } from '@/services/remote/addresses';
import { projectClaude } from '@/services/settings/project-claude';
import { anthropicKey, assistantSettings } from '@/services/settings/settings';
import { buildContext } from './context';
import type { AnalysisOutcome } from './engines';
import { agentAnalysis, apiAnalysis, cliAnalysis } from './engines';
import { findingParams, planOf, playbookFor, storePlaybook } from './playbooks';
import { NOT_ALLOWED } from './visible';

/**
 * An analysis is a one-shot reading that returns a summary and a prioritised list of
 * actions. A person starts one on a finding, a resource, a load scenario or a system
 * analysis, and may pick the model and effort for that one call; wizmoni starts one by
 * itself when a finding opens (auto) and on a timer for the whole project (review), with
 * the model set for each of those in Settings. The ones wizmoni starts run on the API key,
 * because nobody is there to lend a Claude Code session. Each runs in the background and
 * the screen polls the row.
 *
 * A finding analysis is written with placeholders for the values that change, and kept as
 * the playbook for that rule on that resource; see `playbooks.ts`.
 */
export interface StartAnalysis {
  projectId: string;
  findingId?: string | null;
  resourceId?: string | null;
  userId?: string | null;
  trigger?: AnalysisTrigger;
  kind?: AnalysisKind;
  /** A model chosen for this one call; the scope's model otherwise. */
  model?: string | null;
  effort?: Effort | null;
  /** The language to write in, chosen for this one call; the background scope's for auto and review. */
  language?: OutputLanguage | null;
  /** What was computed for a capacity or system analysis, sent to Claude after the context. */
  report?: unknown;
  /** Words shown in the list for a capacity or system analysis: the scenario or the question. */
  label?: string | null;
  followUp?: FollowUp | null;
  subject?: SecuritySubject | null;
  files?: readonly string[];
}

export interface FollowUp {
  parentId: string;
  rootId: string;
  question: string;
}

function kindOf(input: StartAnalysis): AnalysisKind {
  if (input.kind) return input.kind;
  if (input.trigger === 'review') return 'project';
  if (input.findingId) return 'finding';
  return input.resourceId ? 'resource' : 'project';
}

export async function startAnalysis(input: StartAnalysis): Promise<string> {
  const trigger = input.trigger ?? 'manual';
  const settings = await assistantSettings();
  const engine = analysisEngine(settings, trigger);
  const choice = resolveChoice(settings, await projectClaude(input.projectId), input.kind === 'security' && trigger === 'manual' ? 'security' : processOfTrigger(trigger), { model: input.model, effort: input.effort });
  const model = choice.model;
  const effort: Effort = choice.effort;
  const language = languageOf(settings, trigger, isOutputLanguage(input.language) ? input.language : null);
  const agent = engine === 'agent' && input.userId ? await readyAgentFor(input.userId) : null;
  const finding = input.findingId ? await prisma.finding.findUnique({ where: { id: input.findingId } }) : null;
  const row = await prisma.analysis.create({
    data: {
      projectId: input.projectId,
      findingId: input.findingId ?? null,
      resourceId: input.resourceId ?? finding?.resourceId ?? null,
      engine,
      model,
      trigger,
      kind: kindOf(input),
      input: {
        effort,
        language,
        ...(finding && !input.followUp ? { params: findingParams(finding) } : {}),
        ...(input.report !== undefined ? { report: input.report as object } : {}),
        ...(input.label ? { label: input.label.slice(0, 200) } : {}),
        ...(input.subject ? { subject: { ...input.subject } } : {}),
        ...(input.followUp ? { followUp: { parentId: input.followUp.parentId, rootId: input.followUp.rootId, question: input.followUp.question } } : {}),
      },
      createdById: input.userId ?? null,
    },
  });
  await attachFiles(input.files ?? [], { analysisId: row.id });
  if (engine === 'agent' && !agent) {
    await prisma.analysis.update({
      where: { id: row.id },
      data: { status: 'FAILED', finishedAt: new Date(), error: 'You have no paired machine online with Claude Code. Pair one under Settings and start the agent, or choose another engine for analysis.' },
    });
    return row.id;
  }
  if (row.resourceId && (await hiddenFromAssistant(input.projectId)).has(row.resourceId)) {
    await prisma.analysis.update({ where: { id: row.id }, data: { status: 'FAILED', finishedAt: new Date(), error: NOT_ALLOWED } });
    return row.id;
  }
  void execute(row.id, agent ? { id: agent.id, name: agent.name } : null);
  return row.id;
}

function instructionFor(kind: AnalysisKind, params: Record<string, string | number> | null): string {
  if (kind === 'project') return REVIEW_INSTRUCTION;
  if (kind === 'capacity') return CAPACITY_INSTRUCTION;
  if (kind === 'system') return SYSTEM_INSTRUCTION;
  if (kind === 'security') return SECURITY_INSTRUCTION;
  if (kind === 'finding' && params) return `${ANALYSIS_INSTRUCTION}${placeholderInstruction(params)}`;
  return ANALYSIS_INSTRUCTION;
}

interface StoredInput {
  effort?: Effort;
  language?: OutputLanguage;
  params?: Record<string, string | number>;
  report?: unknown;
  followUp?: FollowUp;
}

const THREAD_TURNS = 100;

async function threadBlock(followUp: FollowUp): Promise<{ block: string; ids: string[] }> {
  const rows = await prisma.analysis.findMany({
    where: { OR: [{ id: followUp.rootId }, { input: { path: ['followUp', 'rootId'], equals: followUp.rootId } }], status: 'SUCCEEDED' },
    orderBy: { createdAt: 'desc' },
    take: THREAD_TURNS,
    select: { id: true, input: true, summary: true, actions: true, text: true },
  });
  rows.reverse();
  const turns = rows.map((row) => {
    const stored = (row.input ?? {}) as StoredInput;
    return { question: stored.followUp?.question ?? null, answer: row.actions ?? row.text ?? row.summary };
  });
  return { block: `<earlier_analysis>\n${JSON.stringify(turns, null, 1)}\n</earlier_analysis>`, ids: rows.map((row) => row.id) };
}

async function analysisFiles(id: string, earlier: readonly string[], model: string): Promise<EngineFile[]> {
  const byAnalysis = await filesOfAnalyses([id, ...earlier]);
  const own = await engineFiles((byAnalysis.get(id) ?? []).map((file) => file.id));
  const order = [...earlier].filter((item) => item !== id).reverse();
  const kept = keptFiles(byAnalysis, order, own, { limits: limitsOf(model) });
  return [...own, ...(await engineFiles([...kept]))];
}

async function execute(id: string, machine: { id: string; name: string } | null): Promise<void> {
  const row = await prisma.analysis.findUnique({ where: { id }, include: { finding: true } });
  if (!row) return;
  const trigger = row.trigger as AnalysisTrigger;
  const kind = row.kind as AnalysisKind;
  const stored = (row.input ?? {}) as StoredInput;
  try {
    const settings = await assistantSettings();
    const scope = scopeOf(settings, trigger);
    const model = row.model ?? scope.model;
    const effort = stored.effort ?? scope.effort;
    const params = kind === 'finding' && stored.params ? stored.params : null;
    const language: OutputLanguage = isOutputLanguage(stored.language) ? stored.language : 'en';
    const instruction = `${instructionFor(kind, params)}${stored.followUp ? followUpInstruction(stored.followUp.question) : ''}${settings.history ? HISTORY_INSTRUCTION : ''}${languageInstruction(language)}`;
    let context = await buildContext({
      projectId: row.projectId,
      resourceId: row.resourceId ?? row.finding?.resourceId ?? null,
      findingId: row.findingId,
      history: settings.history,
    });
    if (stored.report !== undefined) context += `\n\n<computed_analysis>\n${JSON.stringify(stored.report, null, 1)}\n</computed_analysis>`;
    const thread = stored.followUp ? await threadBlock(stored.followUp) : null;
    if (thread) context += `\n\n${thread.block}`;
    const files = await analysisFiles(id, thread?.ids ?? [], model);
    let outcome: AnalysisOutcome;
    if (row.engine === 'claude-code') {
      outcome = await cliAnalysis({ context, instruction, model, effort, files });
    } else if (row.engine === 'agent' && machine) {
      outcome = await agentAnalysis({ agentId: machine.id, context, instruction, model, effort, files });
      outcome = { ...outcome, model: `${outcome.model ?? model} · ${machine.name}` };
    } else {
      const { key } = await anthropicKey();
      if (!key) throw new Error('No Anthropic API key is configured. Add one in Settings.');
      outcome = await apiAnalysis({ apiKey: key, model, effort, fallbacks: settings.fallbacks, context, instruction, files });
    }
    const template = outcome.result;
    const result = template && params ? renderResult(template, params) : template;
    let playbookId: string | null = null;
    if (template && params && row.finding) {
      const playbook = await storePlaybook({ finding: row.finding, template, model: outcome.model ?? model, analysisId: id, language }).catch(() => null);
      playbookId = playbook?.id ?? null;
    }
    await prisma.analysis.update({
      where: { id },
      data: {
        status: 'SUCCEEDED',
        finishedAt: new Date(),
        summary: result?.summary ?? null,
        actions: result ? (result as unknown as object) : undefined,
        text: result ? null : outcome.text,
        model: outcome.model ?? model,
        playbookId,
      },
    });
    if (trigger === 'review' && result) await notifyReview(row.projectId, id, result.risk, result.summary, settings.review.notifyRisk);
    if (trigger === 'auto' && result && row.finding && row.finding.status !== 'RESOLVED') {
      const project = await prisma.project.findUnique({ where: { id: row.projectId }, select: { slug: true } });
      await notify({
        projectId: row.projectId,
        kind: 'analysis.ready',
        severity: row.finding.severity,
        titleKey: 'notif.analysis.title',
        bodyKey: `rule.${row.finding.ruleKey}.title`,
        params: { ...(row.finding.params as Record<string, string | number>), subject: row.finding.subject },
        link: project ? `/p/${project.slug}/insights?f=${row.finding.id}` : undefined,
        findingId: row.finding.id,
        analysisId: id,
        actions: planOf(result, 'analysis', outcome.model ?? model),
      });
    }
  } catch (error) {
    await prisma.analysis.update({ where: { id }, data: { status: 'FAILED', finishedAt: new Date(), error: describeError(error) } });
  }
}

const RISK_SEVERITY: Record<Risk, Severity> = { low: 'INFO', medium: 'INFO', high: 'WARN', critical: 'CRIT' };

async function notifyReview(projectId: string, analysisId: string, risk: Risk, summary: string, threshold: Risk): Promise<void> {
  if (riskRank(risk) < riskRank(threshold)) return;
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { slug: true } });
  if (!project) return;
  await notify({
    projectId,
    kind: 'assistant.review',
    severity: RISK_SEVERITY[risk],
    titleKey: 'notif.review.title',
    bodyKey: 'notif.review.body',
    params: { risk, summary: summary.slice(0, 400) },
    link: `/p/${project.slug}/insights?tab=analyses&a=${analysisId}`,
    analysisId,
  });
}

function startOfUtcDay(now: number): Date {
  const day = new Date(now);
  day.setUTCHours(0, 0, 0, 0);
  return day;
}

/** A finding that opens without a playbook is analysed by itself, within the daily allowance; one with a playbook was already answered by the announcement. */
onFinding(async (finding, change, quiet) => {
  if (change !== 'opened' || quiet) return;
  const settings = await assistantSettings();
  if (!settings.auto.enabled) return;
  if (severityRank(finding.severity) < severityRank(settings.auto.severity)) return;
  if (!(await anthropicKey()).key) return;
  if (await playbookFor(finding, settings.auto.language)) return;
  const running = await prisma.analysis.count({ where: { findingId: finding.id, status: 'RUNNING' } });
  if (running) return;
  const today = await prisma.analysis.count({ where: { trigger: 'auto', reused: false, createdAt: { gte: startOfUtcDay(Date.now()) } } });
  if (today >= settings.auto.dailyLimit) return;
  await startAnalysis({ projectId: finding.projectId, findingId: finding.id, resourceId: finding.resourceId, trigger: 'auto', kind: 'finding' });
});

/**
 * The periodic review: once per interval, a whole-project reading for every project that
 * has something to watch. One project is started per tick so a console with many projects
 * spreads the calls out instead of sending them all at once.
 */
export async function reviewTick(now = Date.now()): Promise<void> {
  const settings = await assistantSettings();
  await prisma.analysis.updateMany({
    where: { status: 'RUNNING', createdAt: { lt: new Date(now - 3_600_000) } },
    data: { status: 'FAILED', finishedAt: new Date(now), error: 'Interrupted: the server restarted while this ran.' },
  });
  if (!settings.review.enabled) return;
  if (!(await anthropicKey()).key) return;
  const projects = await prisma.project.findMany({ where: { resources: { some: { enabled: true } } }, select: { id: true }, orderBy: { createdAt: 'asc' } });
  const intervalMs = settings.review.everyHours * 3_600_000;
  for (const project of projects) {
    const last = await prisma.analysis.findFirst({ where: { projectId: project.id, trigger: 'review', kind: 'project' }, orderBy: { createdAt: 'desc' }, select: { createdAt: true, status: true } });
    if (last?.status === 'RUNNING') continue;
    if (last && now - last.createdAt.getTime() < intervalMs) continue;
    await startAnalysis({ projectId: project.id, trigger: 'review', kind: 'project' });
    return;
  }
}
