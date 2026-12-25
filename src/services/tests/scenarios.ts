import type { TestScenario } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { isTimeZone, parseCron } from '@/core/flows/cron';
import type { Baseline } from '@/core/tests/baseline';
import { baselineOf } from '@/core/tests/baseline';
import type { Proposal } from '@/core/tests/generate';
import { proposeScenarios } from '@/core/tests/generate';
import type { HttpStep, Observation, ScenarioInput, ScenarioSettings, ScenarioType, StepResult, TestStep, TestTarget, TestVerdict } from '@/core/tests/model';
import { checkSteps, settingsSchema } from '@/core/tests/model';
import type { RiskLevel, RiskReason } from '@/core/tests/risk';
import { scenarioRisk, scheduleAllowed } from '@/core/tests/risk';
import { checkSpec } from '@/core/tests/sandbox';
import { decryptJson, encryptJson } from '@/services/auth/crypto';
import { prisma } from '@/services/db/client';
import { foreignAddress } from '@/services/remote/addresses';
import { factsFor } from './facts';
import { parseSettings, parseSteps, planOf, stepKey } from './runner';

export class ScenarioError extends Error {}

export interface ScenarioRow {
  id: string;
  name: string;
  type: ScenarioType;
  target: TestTarget;
  resourceId: string | null;
  resourceName: string | null;
  resourceKind: string | null;
  level: RiskLevel;
  reasons: RiskReason[];
  steps: number;
  schedule: { cron: string; timeZone: string; enabled: boolean };
  lastRunAt: number | null;
  lastRun: { id: string; verdict: TestVerdict | null; status: string; startedAt: number } | null;
  baselineAt: number | null;
  valid: boolean;
}

export interface ScenarioDetail extends ScenarioRow {
  input: ScenarioInput;
  secretNames: string[];
  baseline: Baseline | null;
}

type ScenarioWithResource = TestScenario & { resource: { name: string; kind: string } | null };

function json(value: unknown): Prisma.InputJsonValue {
  return value as Prisma.InputJsonValue;
}

function secretsOf(row: Pick<TestScenario, 'secret'>): Record<string, string> {
  try {
    return decryptJson<Record<string, string>>(row.secret) ?? {};
  } catch {
    return {};
  }
}

function rowOf(row: ScenarioWithResource, last: ScenarioRow['lastRun']): ScenarioRow {
  const steps = parseSteps(row.steps);
  const settings = parseSettings(row.settings);
  const type = row.type as ScenarioType;
  const risk = steps ? scenarioRisk(type, steps) : { level: 'read-only' as RiskLevel, reasons: [] };
  return {
    id: row.id,
    name: row.name,
    type,
    target: row.target as TestTarget,
    resourceId: row.resourceId,
    resourceName: row.resource?.name ?? null,
    resourceKind: row.resource?.kind ?? null,
    level: risk.level,
    reasons: risk.reasons,
    steps: steps?.length ?? 0,
    schedule: { cron: row.schedule ?? '', timeZone: row.timeZone, enabled: row.scheduleOn },
    lastRunAt: row.lastRunAt?.getTime() ?? null,
    lastRun: last,
    baselineAt: row.baselineAt?.getTime() ?? null,
    valid: Boolean(steps && settings),
  };
}

async function lastRuns(scenarioIds: string[]): Promise<Map<string, NonNullable<ScenarioRow['lastRun']>>> {
  const out = new Map<string, NonNullable<ScenarioRow['lastRun']>>();
  if (!scenarioIds.length) return out;
  const runs = await prisma.testRun.findMany({
    where: { scenarioId: { in: scenarioIds } },
    orderBy: { startedAt: 'desc' },
    distinct: ['scenarioId'],
    select: { id: true, scenarioId: true, verdict: true, status: true, startedAt: true },
  });
  for (const run of runs) if (run.scenarioId) out.set(run.scenarioId, { id: run.id, verdict: run.verdict as TestVerdict | null, status: run.status, startedAt: run.startedAt.getTime() });
  return out;
}

export async function scenarioRows(projectId: string): Promise<ScenarioRow[]> {
  const rows = await prisma.testScenario.findMany({ where: { projectId }, include: { resource: { select: { name: true, kind: true } } }, orderBy: [{ updatedAt: 'desc' }] });
  const last = await lastRuns(rows.map((row) => row.id));
  return rows.map((row) => rowOf(row, last.get(row.id) ?? null));
}

export async function scenarioDetail(projectId: string, id: string): Promise<ScenarioDetail | null> {
  const row = await prisma.testScenario.findFirst({ where: { id, projectId }, include: { resource: { select: { name: true, kind: true } } } });
  if (!row) return null;
  const last = await lastRuns([row.id]);
  const steps = parseSteps(row.steps) ?? [];
  const settings = parseSettings(row.settings) ?? settingsSchema.parse({});
  const secretNames = Object.keys(secretsOf(row));
  return {
    ...rowOf(row, last.get(row.id) ?? null),
    input: {
      name: row.name,
      resourceId: row.resourceId,
      type: row.type as ScenarioType,
      target: row.target as TestTarget,
      steps,
      settings,
      secrets: secretNames.map((name) => ({ name, value: '' })),
      schedule: { cron: row.schedule ?? '', timeZone: row.timeZone, enabled: row.scheduleOn },
    },
    secretNames,
    baseline: baselineOf(row.baseline),
  };
}

function mergeSecrets(existing: Record<string, string>, input: ScenarioInput['secrets']): Record<string, string> {
  const out: Record<string, string> = {};
  for (const item of input) {
    if (item.value !== '') out[item.name] = item.value;
    else if (existing[item.name] !== undefined) out[item.name] = existing[item.name];
  }
  return out;
}

export function validateInput(input: ScenarioInput): string | null {
  const steps = checkSteps(input.type, input.steps, input.settings);
  if (steps) return steps;
  if (input.settings.sandbox) {
    const spec = checkSpec(input.settings.sandbox);
    if (!spec.ok) return spec.error;
  }
  if (input.target === 'sandbox' && input.steps.some((step) => step.kind === 'http' && !step.url.startsWith('{{base}}'))) return 'tests.error.sandboxUrl';
  if (input.schedule.enabled) {
    if (!parseCron(input.schedule.cron)) return 'tests.error.cron';
    if (!isTimeZone(input.schedule.timeZone)) return 'tests.error.timeZone';
    const risk = scenarioRisk(input.type, input.steps);
    if (!scheduleAllowed(risk.level, input.target)) return 'tests.error.scheduleRisky';
    if (input.target === 'sandbox' && !input.settings.sandbox) return 'tests.error.noSandbox';
  }
  return null;
}

export async function saveScenario(projectId: string, id: string | null, input: ScenarioInput, userId: string | null): Promise<string> {
  const problem = validateInput(input);
  if (problem) throw new ScenarioError(problem);
  if (input.resourceId) {
    const resource = await prisma.resource.findFirst({ where: { id: input.resourceId, projectId }, select: { id: true } });
    if (!resource) throw new ScenarioError('tests.error.resource');
  }
  if (await foreignAddress(projectId, [input.steps, input.settings])) throw new ScenarioError('remote.error.otherProject');
  const existing = id ? await prisma.testScenario.findFirst({ where: { id, projectId } }) : null;
  if (id && !existing) throw new ScenarioError('tests.error.scenario');
  const secrets = mergeSecrets(existing ? secretsOf(existing) : {}, input.secrets);
  const data = {
    name: input.name,
    resourceId: input.resourceId,
    type: input.type,
    target: input.target,
    steps: json(input.steps),
    settings: json(input.settings),
    secret: Object.keys(secrets).length ? encryptJson(secrets) : null,
    schedule: input.schedule.cron || null,
    timeZone: input.schedule.timeZone || 'UTC',
    scheduleOn: input.schedule.enabled,
    scheduleById: input.schedule.enabled ? (existing?.scheduleOn && existing.scheduleById ? existing.scheduleById : userId) : null,
  };
  if (existing) {
    await prisma.testScenario.update({ where: { id: existing.id }, data: { ...data, ...(existing.type !== input.type ? { baseline: Prisma.DbNull, baselineAt: null } : {}) } });
    return existing.id;
  }
  const created = await prisma.testScenario.create({ data: { ...data, projectId, createdById: userId } });
  return created.id;
}

export async function deleteScenario(projectId: string, id: string): Promise<boolean> {
  const running = await prisma.testRun.findFirst({ where: { scenarioId: id, projectId, status: 'running' }, select: { id: true } });
  if (running) throw new ScenarioError('tests.error.busy');
  const result = await prisma.testScenario.deleteMany({ where: { id, projectId } });
  return result.count > 0;
}

export async function setSchedule(projectId: string, id: string, enabled: boolean, userId: string | null): Promise<void> {
  const detail = await scenarioDetail(projectId, id);
  if (!detail) throw new ScenarioError('tests.error.scenario');
  const problem = validateInput({ ...detail.input, schedule: { ...detail.input.schedule, enabled } });
  if (problem) throw new ScenarioError(problem);
  await prisma.testScenario.update({ where: { id }, data: { scheduleOn: enabled, scheduleById: enabled ? userId : null } });
}

export async function acceptBaseline(projectId: string, runId: string): Promise<string> {
  const run = await prisma.testRun.findFirst({ where: { id: runId, projectId, status: 'completed' } });
  if (!run?.scenarioId) throw new ScenarioError('tests.error.run');
  const scenario = await prisma.testScenario.findFirst({ where: { id: run.scenarioId, projectId }, select: { id: true, baseline: true } });
  if (!scenario) throw new ScenarioError('tests.error.scenario');
  const plan = planOf(run);
  const results = (run.steps as unknown as StepResult[]) ?? [];
  const steps: Record<string, Observation> = { ...(baselineOf(scenario.baseline)?.steps ?? {}) };
  let taken = 0;
  plan.steps.forEach((step: TestStep, index: number) => {
    const observation = results[index]?.observation;
    if (step.kind !== 'http' || !(step as HttpStep).compare || !observation) return;
    steps[stepKey(step)] = observation;
    taken += 1;
  });
  if (!taken) throw new ScenarioError('tests.error.noObservation');
  await prisma.testScenario.update({ where: { id: scenario.id }, data: { baseline: json({ at: Date.now(), steps }), baselineAt: new Date() } });
  return scenario.id;
}

export async function clearBaseline(projectId: string, scenarioId: string): Promise<boolean> {
  const result = await prisma.testScenario.updateMany({ where: { id: scenarioId, projectId }, data: { baseline: Prisma.DbNull, baselineAt: null } });
  return result.count > 0;
}

export async function proposalsFor(projectId: string, resourceId: string): Promise<Proposal[] | null> {
  const facts = await factsFor(projectId, resourceId, { discover: true });
  if (!facts) return null;
  return proposeScenarios(facts);
}

export function settingsOf(value: unknown): ScenarioSettings {
  return parseSettings(value) ?? settingsSchema.parse({});
}
