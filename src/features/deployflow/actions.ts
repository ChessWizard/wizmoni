'use server';

import { z } from 'zod';
import { claudePickSchema } from '@/core/claude/processes';
import { TEXT_TOO_LONG, claudeQuestion } from '@/core/claude/text';
import type { FlowDefinition, FlowInput } from '@/core/deployflow/model';
import { flowDefinitionSchema } from '@/core/deployflow/model';
import type { ReleaseReview, StepChanges } from '@/core/deployflow/changes';
import type { PlannedFlow } from '@/core/deployflow/plan';
import type { Preflight } from '@/core/deployflow/preflight';
import { MAX_SCHEDULE_LINKS } from '@/core/deployflow/schedule';
import { preflight } from '@/core/deployflow/preflight';
import { describeError } from '@/core/format/errors';
import { audit } from '@/services/audit/log';
import { requireFeature } from '@/services/auth/guard';
import { type Deferred, settleOrDefer } from '@/services/claude/deferred';
import { preflightFacts } from '@/services/deployflow/facts';
import { collectChanges, reviewRelease } from '@/services/deployflow/changes';
import { diagnoseFlowRun } from '@/services/deployflow/diagnosis';
import { FlowError, deleteFlow, flowDetail, saveFlow } from '@/services/deployflow/flows';
import { draftFlow } from '@/services/deployflow/planner';
import { deleteSchedule, projectReleaseDefinition, saveSchedule } from '@/services/deployflow/schedules';
import { advanceRun, cancelFlowRun, decideApproval, startFlowRun } from '@/services/deployflow/runner';
import type { RunView, StepLabels } from '@/services/deployflow/view';
import { runView, stepLabels } from '@/services/deployflow/view';
import { getLocale } from '@/services/panel/locale';
import { revalidatePath } from '@/services/panel/revalidate';
import { fileIdsSchema, withRequestFiles } from '@/services/files/request';

type Failed = { error: string; detail?: string | null };

function failed(error: unknown): Failed {
  if (error instanceof FlowError) return { error: error.key, detail: error.detail };
  throw error;
}

function refresh(): void {
  revalidatePath('/p', 'layout');
}

export async function saveFlowAction(projectId: string, id: string | null, input: FlowInput): Promise<{ ok: true; id: string } | Failed> {
  const user = await requireFeature('delivery.deployFlows.manage', projectId);
  try {
    const saved = await saveFlow(projectId, id, input, user.id);
    await audit(id ? 'deployflow.updated' : 'deployflow.created', { flow: saved.name, steps: input.definition.steps.length }, { projectId, userId: user.id });
    refresh();
    return { ok: true, id: saved.id };
  } catch (error) {
    return failed(error);
  }
}

export async function deleteFlowAction(projectId: string, id: string): Promise<{ ok: true } | Failed> {
  const user = await requireFeature('delivery.deployFlows.manage', projectId);
  try {
    const removed = await deleteFlow(projectId, id);
    if (!removed) return { error: 'deployflow.error.missing' };
    await audit('deployflow.deleted', { flow: removed.name }, { projectId, userId: user.id });
    refresh();
    return { ok: true };
  } catch (error) {
    return failed(error);
  }
}

export async function preflightAction(projectId: string, definition: unknown, selection: string[]): Promise<{ ok: true; preflight: Preflight; labels: Record<string, StepLabels> } | Failed> {
  await requireFeature('delivery.deployFlows', projectId);
  const parsed = flowDefinitionSchema.safeParse(definition);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message.startsWith('deployflow.') ? parsed.error.issues[0].message : 'deployflow.error.invalid' };
  const chosen = z.array(z.string().max(40)).max(40).safeParse(selection);
  const [facts, labels] = await Promise.all([preflightFacts(projectId), stepLabels(projectId, parsed.data)]);
  return { ok: true, preflight: preflight(parsed.data, facts, chosen.success ? chosen.data : []), labels };
}

export async function startFlowAction(projectId: string, input: { flowId: string; selection: string[]; acceptWarnings: boolean }): Promise<{ ok: true; runId: string } | Failed> {
  const user = await requireFeature('delivery.deployFlows.run', projectId);
  try {
    const started = await startFlowRun(projectId, { flowId: input.flowId, selection: input.selection, trigger: 'manual', userId: user.id, acceptWarnings: input.acceptWarnings });
    void advanceRun(started.id).catch((error: unknown) => console.error(`[wizmoni] deploy flow ${started.id}: ${describeError(error)}`));
    refresh();
    return { ok: true, runId: started.id };
  } catch (error) {
    return failed(error);
  }
}

export async function runStateAction(projectId: string, runId: string): Promise<RunView | null> {
  await requireFeature('delivery.deployFlows', projectId);
  return runView(projectId, runId);
}

export async function decideApprovalAction(projectId: string, runId: string, stepId: string, approve: boolean): Promise<{ ok: true } | Failed> {
  const user = await requireFeature('delivery.deployFlows.approve', projectId);
  const done = await decideApproval(projectId, runId, stepId, approve, user.id);
  if (!done) return { error: 'deployflow.error.notWaiting' };
  void advanceRun(runId).catch(() => undefined);
  return { ok: true };
}

export async function cancelFlowRunAction(projectId: string, runId: string, stopPipelines: boolean): Promise<{ ok: true; stopped: number; failed: number } | Failed> {
  const user = await requireFeature('delivery.deployFlows.run', projectId);
  const result = await cancelFlowRun(projectId, runId, user.id, stopPipelines === true);
  if (!result) return { error: 'deployflow.error.notRunning' };
  refresh();
  return { ok: true, ...result };
}

const draftInput = z.object({ prompt: claudeQuestion().min(3, 'deployflow.plan.error.prompt'), current: flowDefinitionSchema.nullable().default(null), files: fileIdsSchema });

export async function draftFlowAction(projectId: string, input: { prompt: string; current: FlowDefinition | null; files?: string[] }, pick?: unknown): Promise<Deferred<{ ok: true; flow: PlannedFlow; model: string } | Failed>> {
  const user = await requireFeature(['delivery.deployFlows.manage', 'delivery.deployFlows.claude'], projectId);
  const parsed = draftInput.safeParse(input);
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? '';
    return { error: message === TEXT_TOO_LONG || message.startsWith('deployflow.') ? message : 'deployflow.error.invalid' };
  }
  const chosen = claudePickSchema.safeParse(pick ?? {});
  const language = (chosen.success ? chosen.data.language : null) ?? (await getLocale());
  return settleOrDefer(user.id, async () => {
    const result = await withRequestFiles(parsed.data.files, { ownerId: user.id, place: 'deployflow', projectId }, (files) => draftFlow({ projectId, userId: user.id, prompt: parsed.data.prompt, current: parsed.data.current, language, pick: chosen.success ? chosen.data : null, files }));
    if ('error' in result) return { error: result.error };
    return { ok: true as const, flow: result.flow, model: result.model };
  });
}

export async function saveScheduleAction(projectId: string, id: string | null, input: unknown): Promise<{ ok: true; id: string; nextRunAt: number | null } | Failed> {
  const user = await requireFeature('delivery.deployFlows.manage', projectId);
  try {
    const saved = await saveSchedule(projectId, id, input, user.id);
    await audit(id ? 'deployflow.schedule.updated' : 'deployflow.schedule.created', { schedule: saved.name, nextRunAt: saved.nextRunAt ? new Date(saved.nextRunAt).toISOString() : null }, { projectId, userId: user.id });
    refresh();
    return { ok: true, id: saved.id, nextRunAt: saved.nextRunAt };
  } catch (error) {
    return failed(error);
  }
}

export async function deleteScheduleAction(projectId: string, id: string): Promise<{ ok: true } | Failed> {
  const user = await requireFeature('delivery.deployFlows.manage', projectId);
  const removed = await deleteSchedule(projectId, id);
  if (!removed) return { error: 'deployflow.schedule.error.missing' };
  await audit('deployflow.schedule.deleted', { schedule: removed.name }, { projectId, userId: user.id });
  refresh();
  return { ok: true };
}

export async function previewReleaseAction(projectId: string, linkIds: string[], verify: boolean): Promise<{ ok: true; definition: FlowDefinition; preflight: Preflight } | Failed> {
  await requireFeature('delivery.deployFlows', projectId);
  const ids = z.array(z.string()).max(MAX_SCHEDULE_LINKS).safeParse(linkIds);
  if (!ids.success || !ids.data.length) return { error: 'deployflow.schedule.error.links' };
  const definition = await projectReleaseDefinition(projectId, ids.data, verify, await getLocale());
  if (!definition) return { error: 'deployflow.schedule.error.links' };
  return { ok: true, definition, preflight: preflight(definition, await preflightFacts(projectId), []) };
}

const releaseInput = z.object({ flowId: z.string().nullable().default(null), definition: z.unknown().optional(), selection: z.array(z.string()).max(40).default([]) });

async function releaseDefinition(projectId: string, raw: unknown): Promise<{ definition: FlowDefinition; name: string; selection: string[] } | null> {
  const parsed = releaseInput.safeParse(raw);
  if (!parsed.success) return null;
  if (parsed.data.flowId) {
    const flow = await flowDetail(projectId, parsed.data.flowId);
    return flow ? { definition: flow.definition, name: flow.name, selection: parsed.data.selection } : null;
  }
  const definition = flowDefinitionSchema.safeParse(parsed.data.definition);
  return definition.success ? { definition: definition.data, name: 'Release', selection: parsed.data.selection } : null;
}

export async function releaseChangesAction(projectId: string, input: { flowId?: string | null; definition?: unknown; selection: string[] }): Promise<{ ok: true; steps: StepChanges[] } | Failed> {
  await requireFeature('delivery.deployFlows', projectId);
  const release = await releaseDefinition(projectId, input);
  if (!release) return { error: 'deployflow.error.invalid' };
  const collected = await collectChanges(projectId, release.definition, release.selection);
  return { ok: true, steps: collected.steps };
}

export async function reviewReleaseAction(projectId: string, input: { flowId?: string | null; definition?: unknown; selection: string[] }, pick?: unknown): Promise<Deferred<{ ok: true; review: ReleaseReview; model: string } | Failed>> {
  const user = await requireFeature('delivery.deployFlows.claude', projectId);
  const release = await releaseDefinition(projectId, input);
  if (!release) return { error: 'deployflow.error.invalid' };
  const chosen = claudePickSchema.safeParse(pick ?? {});
  const language = (chosen.success ? chosen.data.language : null) ?? (await getLocale());
  return settleOrDefer(user.id, async () => {
    const result = await reviewRelease({ projectId, userId: user.id, name: release.name, definition: release.definition, selection: release.selection, language, pick: chosen.success ? chosen.data : null });
    if ('error' in result) return { error: result.error };
    await audit('deployflow.reviewed', { flow: release.name, verdict: result.review.verdict, risks: result.review.risks.length, analysisId: result.analysisId, model: result.model }, { projectId, userId: user.id });
    return { ok: true as const, review: result.review, model: result.model };
  });
}

export async function diagnoseFlowRunAction(projectId: string, runId: string, pick?: unknown): Promise<Deferred<{ ok: true; analysisId: string } | Failed>> {
  const user = await requireFeature('delivery.deployFlows.claude', projectId);
  const chosen = claudePickSchema.safeParse(pick ?? {});
  const language = (chosen.success ? chosen.data.language : null) ?? (await getLocale());
  return settleOrDefer(user.id, async () => {
    const result = await diagnoseFlowRun({ projectId, userId: user.id, runId, language, pick: chosen.success ? chosen.data : null });
    if ('error' in result) return { error: result.error };
    await audit('deployflow.run.diagnosed', { run: runId, analysisId: result.analysisId, model: result.model }, { projectId, userId: user.id });
    refresh();
    return { ok: true as const, analysisId: result.analysisId };
  });
}
