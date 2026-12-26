'use server';

import { allows } from '@/core/auth/claims';
import { revalidatePath } from 'next/cache';
import type { SandboxSpec } from '@/core/agent/sandbox';
import type { Proposal } from '@/core/tests/generate';
import type { TestTarget } from '@/core/tests/model';
import { TEST_TARGETS, firstIssue, scenarioInputSchema } from '@/core/tests/model';
import type { Note } from '@/core/tests/sandbox';
import { audit } from '@/services/audit/log';
import { requireFeature } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';
import { TestRunError, abortRun, startRun } from '@/services/tests/runner';
import { ScenarioError, acceptBaseline, clearBaseline, deleteScenario, proposalsFor, saveScenario, setSchedule } from '@/services/tests/scenarios';
import { draftSpec, readinessFor } from '@/services/tests/sandbox';

type Failure = { error: string };
type Result = { ok: true } | Failure;

function refresh(): void {
  revalidatePath('/p', 'layout');
}

async function guarded<T>(work: () => Promise<T>): Promise<{ value: T } | Failure> {
  try {
    return { value: await work() };
  } catch (error) {
    if (error instanceof ScenarioError || error instanceof TestRunError) return { error: error.message };
    throw error;
  }
}

async function ownsResource(projectId: string, resourceId: string): Promise<boolean> {
  return Boolean(await prisma.resource.findFirst({ where: { id: resourceId, projectId }, select: { id: true } }));
}

export async function proposeTestsAction(projectId: string, resourceId: string): Promise<{ ok: true; proposals: Proposal[] } | Failure> {
  await requireFeature(['tests.scenarios.manage', 'tests.scenarios.claude'], projectId);
  if (!(await ownsResource(projectId, resourceId))) return { error: 'tests.error.resource' };
  const result = await guarded(() => proposalsFor(projectId, resourceId));
  if ('error' in result) return result;
  if (!result.value) return { error: 'tests.error.resource' };
  return { ok: true, proposals: result.value };
}

export async function saveScenarioAction(projectId: string, id: string | null, input: unknown): Promise<{ ok: true; id: string } | Failure> {
  const user = await requireFeature('tests.scenarios.manage', projectId);
  const parsed = scenarioInputSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const result = await guarded(() => saveScenario(projectId, id, parsed.data, user.id));
  if ('error' in result) return result;
  await audit(id ? 'test.scenario.updated' : 'test.scenario.created', { id: result.value, name: parsed.data.name, type: parsed.data.type, target: parsed.data.target }, { projectId, userId: user.id });
  refresh();
  return { ok: true, id: result.value };
}

export async function deleteScenarioAction(projectId: string, id: string): Promise<Result> {
  const user = await requireFeature('tests.scenarios.manage', projectId);
  const result = await guarded(() => deleteScenario(projectId, id));
  if ('error' in result) return result;
  if (!result.value) return { error: 'tests.error.scenario' };
  await audit('test.scenario.deleted', { id }, { projectId, userId: user.id });
  refresh();
  return { ok: true };
}

export async function setScheduleAction(projectId: string, id: string, enabled: boolean): Promise<Result> {
  const user = await requireFeature('tests.scenarios.manage', projectId);
  const result = await guarded(() => setSchedule(projectId, id, Boolean(enabled), user.id));
  if ('error' in result) return result;
  await audit('test.scenario.schedule', { id, enabled: Boolean(enabled) }, { projectId, userId: user.id });
  refresh();
  return { ok: true };
}

export async function startTestRunAction(projectId: string, scenarioId: string, input: { target?: string; confirm?: string }): Promise<{ ok: true; runId: string } | Failure> {
  const user = await requireFeature('tests.runs.start', projectId);
  const target = input.target && (TEST_TARGETS as readonly string[]).includes(input.target) ? (input.target as TestTarget) : undefined;
  const result = await guarded(() =>
    startRun(projectId, scenarioId, { target, confirm: typeof input.confirm === 'string' ? input.confirm.slice(0, 200) : '', userId: user.id, canConfigure: allows(user.access, 'tests.runs.production'), trigger: 'manual' }),
  );
  if ('error' in result) return result;
  await audit('test.run.started', { id: result.value.id, scenarioId, target: result.value.target }, { projectId, userId: user.id });
  refresh();
  return { ok: true, runId: result.value.id };
}

export async function abortTestRunAction(projectId: string, runId: string): Promise<Result> {
  const user = await requireFeature('tests.runs.start', projectId);
  const stopped = await abortRun(projectId, runId);
  if (!stopped) return { error: 'tests.error.run' };
  await audit('test.run.stopped', { id: runId }, { projectId, userId: user.id });
  refresh();
  return { ok: true };
}

export async function acceptBaselineAction(projectId: string, runId: string): Promise<Result> {
  const user = await requireFeature('tests.runs.baselines', projectId);
  const result = await guarded(() => acceptBaseline(projectId, runId));
  if ('error' in result) return result;
  await audit('test.baseline.accepted', { scenarioId: result.value, runId }, { projectId, userId: user.id });
  refresh();
  return { ok: true };
}

export async function clearBaselineAction(projectId: string, scenarioId: string): Promise<Result> {
  const user = await requireFeature('tests.runs.baselines', projectId);
  if (!(await clearBaseline(projectId, scenarioId))) return { error: 'tests.error.scenario' };
  await audit('test.baseline.cleared', { scenarioId }, { projectId, userId: user.id });
  refresh();
  return { ok: true };
}

export async function draftSandboxAction(projectId: string, resourceId: string): Promise<{ ok: true; spec: SandboxSpec; notes: Note[] } | Failure> {
  await requireFeature('tests.scenarios.manage', projectId);
  if (!(await ownsResource(projectId, resourceId))) return { error: 'tests.error.resource' };
  const draft = await draftSpec(projectId, resourceId);
  if (!draft) return { error: 'tests.error.resource' };
  return { ok: true, ...draft };
}

export async function sandboxReadinessAction(projectId: string, spec: unknown): Promise<{ ok: true; agent: string | null; reasons: Note[] }> {
  const user = await requireFeature('tests.scenarios.manage', projectId);
  const readiness = await readinessFor(user.id, spec);
  return { ok: true, ...readiness };
}
