import type { TestRun } from '@prisma/client';
import type { LoadPoint, RunLog, RunSummary, ScenarioType, StepResult, TestEndReason, TestTarget, TestVerdict } from '@/core/tests/model';
import { EMPTY_SUMMARY } from '@/core/tests/model';
import type { RiskLevel } from '@/core/tests/risk';
import { prisma } from '@/services/db/client';
import type { RunPlan } from './runner';
import { planOf, runIsLive } from './runner';

export interface RunRow {
  id: string;
  scenarioId: string | null;
  name: string;
  type: ScenarioType;
  target: TestTarget;
  trigger: string;
  status: string;
  verdict: TestVerdict | null;
  endReason: TestEndReason | null;
  level: RiskLevel;
  resourceName: string | null;
  startedAt: number;
  endedAt: number | null;
  summary: RunSummary;
  loadTestId: string | null;
}

export interface RunDetail extends RunRow {
  plan: RunPlan;
  steps: StepResult[];
  logs: RunLog[];
  points: LoadPoint[];
  heartbeatAt: number;
  abortAt: number | null;
  live: boolean;
  scenarioExists: boolean;
  baselineAt: number | null;
}

export interface TrendRun {
  at: number;
  verdict: TestVerdict | null;
}

export interface TestsOverview {
  recent: RunRow[];
  running: RunRow[];
  trend: TrendRun[];
  scenarios: number;
  scheduled: { id: string; name: string; type: ScenarioType; cron: string; timeZone: string; lastRunAt: number | null }[];
}

const TREND_DAYS = 14;

type RunListRow = Pick<TestRun, 'id' | 'scenarioId' | 'name' | 'type' | 'target' | 'trigger' | 'status' | 'verdict' | 'endReason' | 'startedAt' | 'endedAt' | 'summary' | 'loadTestId' | 'plan'>;

const LIST_SELECT = { id: true, scenarioId: true, name: true, type: true, target: true, trigger: true, status: true, verdict: true, endReason: true, startedAt: true, endedAt: true, summary: true, loadTestId: true, plan: true } as const;

function rowOf(run: RunListRow): RunRow {
  const plan = planOf(run);
  return {
    id: run.id,
    scenarioId: run.scenarioId,
    name: run.name,
    type: run.type as ScenarioType,
    target: run.target as TestTarget,
    trigger: run.trigger,
    status: run.status,
    verdict: run.verdict as TestVerdict | null,
    endReason: run.endReason as TestEndReason | null,
    level: plan?.level ?? 'read-only',
    resourceName: plan?.resourceName ?? null,
    startedAt: run.startedAt.getTime(),
    endedAt: run.endedAt?.getTime() ?? null,
    summary: { ...EMPTY_SUMMARY, ...((run.summary as unknown as Partial<RunSummary>) ?? {}) },
    loadTestId: run.loadTestId,
  };
}

export async function runRows(projectId: string, options: { scenarioId?: string; limit?: number } = {}): Promise<RunRow[]> {
  const runs = await prisma.testRun.findMany({
    where: { projectId, ...(options.scenarioId ? { scenarioId: options.scenarioId } : {}) },
    orderBy: { startedAt: 'desc' },
    take: Math.min(Math.max(options.limit ?? 100, 1), 500),
    select: LIST_SELECT,
  });
  return runs.map(rowOf);
}

export async function runDetail(projectId: string, runId: string): Promise<RunDetail | null> {
  const run = await prisma.testRun.findFirst({ where: { id: runId, projectId } });
  if (!run) return null;
  const scenario = run.scenarioId ? await prisma.testScenario.findFirst({ where: { id: run.scenarioId, projectId }, select: { baselineAt: true } }) : null;
  return {
    ...rowOf(run),
    plan: planOf(run),
    steps: (run.steps as unknown as StepResult[]) ?? [],
    logs: (run.logs as unknown as RunLog[]) ?? [],
    points: (run.points as unknown as LoadPoint[]) ?? [],
    heartbeatAt: run.heartbeatAt.getTime(),
    abortAt: run.abortAt?.getTime() ?? null,
    live: runIsLive(run.id),
    scenarioExists: Boolean(scenario),
    baselineAt: scenario?.baselineAt?.getTime() ?? null,
  };
}

export async function testsOverview(projectId: string, now = Date.now()): Promise<TestsOverview> {
  const since = new Date(now - TREND_DAYS * 86_400_000);
  const [recent, running, trend, scenarios, scheduled] = await Promise.all([
    prisma.testRun.findMany({ where: { projectId }, orderBy: { startedAt: 'desc' }, take: 10, select: LIST_SELECT }),
    prisma.testRun.findMany({ where: { projectId, status: 'running' }, orderBy: { startedAt: 'desc' }, take: 20, select: LIST_SELECT }),
    prisma.testRun.findMany({ where: { projectId, startedAt: { gte: since } }, orderBy: { startedAt: 'asc' }, take: 5000, select: { startedAt: true, verdict: true } }),
    prisma.testScenario.count({ where: { projectId } }),
    prisma.testScenario.findMany({ where: { projectId, scheduleOn: true }, orderBy: { name: 'asc' }, take: 50, select: { id: true, name: true, type: true, schedule: true, timeZone: true, lastRunAt: true } }),
  ]);
  return {
    recent: recent.map(rowOf),
    running: running.map(rowOf),
    trend: trend.map((run) => ({ at: run.startedAt.getTime(), verdict: run.verdict as TestVerdict | null })),
    scenarios,
    scheduled: scheduled.map((row) => ({ id: row.id, name: row.name, type: row.type as ScenarioType, cron: row.schedule ?? '', timeZone: row.timeZone, lastRunAt: row.lastRunAt?.getTime() ?? null })),
  };
}
