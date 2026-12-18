import { progress, statesOf } from '@/core/deployflow/run';
import { prisma } from '@/services/db/client';
import { translateDynamic } from '@/shared/i18n/translate';
import { definitionOf } from './flows';

const MAX_RUNS = 30;

function text(key: string | null): string | null {
  if (!key) return null;
  return translateDynamic('en', key, {}, key);
}

export async function releaseDigest(project: { id: string; slug: string }, options: { flow?: string | null; limit?: number; details?: boolean } = {}) {
  const limit = Math.max(1, Math.min(MAX_RUNS, options.limit ?? 10));
  const wanted = options.flow?.trim().toLowerCase() || null;
  const flows = await prisma.deployFlow.findMany({ where: { projectId: project.id }, orderBy: { name: 'asc' }, select: { id: true, name: true, description: true, definition: true } });
  const matched = wanted ? flows.filter((flow) => flow.name.toLowerCase().includes(wanted) || flow.id === wanted) : flows;
  const flowIds = wanted ? matched.map((flow) => flow.id) : null;
  const [runs, schedules] = await Promise.all([
    prisma.deployFlowRun.findMany({ where: { projectId: project.id, ...(flowIds ? { flowId: { in: flowIds } } : {}) }, orderBy: { startedAt: 'desc' }, take: limit }),
    prisma.deploySchedule.findMany({ where: { projectId: project.id, ...(flowIds ? { flowId: { in: flowIds } } : {}) }, orderBy: [{ enabled: 'desc' }, { nextRunAt: 'asc' }], include: { flow: { select: { name: true } } } }),
  ]);
  const people = await prisma.user.findMany({ where: { id: { in: [...new Set(runs.map((run) => run.startedById).filter((id): id is string => Boolean(id)))] } }, select: { id: true, name: true, email: true } });
  const personOf = new Map(people.map((person) => [person.id, person.name ?? person.email]));
  const failedRuns = runs.filter((run) => run.status === 'failure').map((run) => run.id);
  const diagnoses = failedRuns.length
    ? await prisma.analysis.findMany({ where: { projectId: project.id, kind: 'deployflow-diagnosis', status: 'SUCCEEDED' }, orderBy: { createdAt: 'desc' }, take: 40, select: { summary: true, input: true } })
    : [];
  const diagnosisOf = new Map<string, string>();
  for (const row of diagnoses) {
    const runId = row.input && typeof row.input === 'object' && 'runId' in row.input ? String((row.input as { runId: unknown }).runId) : null;
    if (runId && row.summary && !diagnosisOf.has(runId)) diagnosisOf.set(runId, row.summary);
  }
  const base = `/p/${project.slug}/delivery?tab=flows`;
  return {
    flows: matched.map((flow) => {
      const definition = definitionOf(flow.definition);
      return {
        name: flow.name,
        description: flow.description || null,
        steps: definition?.steps.map((step) => ({ id: step.id, name: step.name, kind: step.kind, after: step.needs, onFailure: step.onFailure })) ?? [],
        parallel: definition?.parallel ?? null,
        rollbackOnFailure: definition?.rollbackOnFailure ?? false,
        link: `${base}&flow=${flow.id}`,
      };
    }),
    recentRuns: runs.map((run) => {
      const definition = definitionOf(run.definition);
      const states = definition ? statesOf(run.steps, definition) : {};
      const steps = definition?.steps ?? [];
      const failed = steps.filter((step) => states[step.id]?.status === 'failure');
      const active = steps.filter((step) => states[step.id]?.status === 'running' || states[step.id]?.status === 'waiting');
      return {
        name: run.name,
        status: run.status,
        trigger: run.trigger,
        partial: run.selection.length > 0,
        startedAt: run.startedAt.toISOString(),
        endedAt: run.endedAt?.toISOString() ?? null,
        startedBy: run.startedById ? (personOf.get(run.startedById) ?? null) : null,
        succeeded: (() => {
          const count = progress(states, run.selection);
          return `${count.done}/${count.total}`;
        })(),
        error: text(run.error),
        failedSteps: failed.map((step) => ({ name: step.name, kind: step.kind, error: text(states[step.id].error), detail: states[step.id].detail })),
        activeSteps: active.map((step) => ({ name: step.name, kind: step.kind, status: states[step.id].status })),
        ...(options.details ? { steps: steps.map((step) => ({ name: step.name, kind: step.kind, status: states[step.id]?.status ?? 'pending' })) } : {}),
        diagnosis: diagnosisOf.get(run.id) ?? null,
        link: `${base}${run.flowId ? `&flow=${run.flowId}` : ''}&run=${run.id}`,
      };
    }),
    schedules: schedules.map((schedule) => ({
      name: schedule.name,
      runs: schedule.flow ? `flow ${schedule.flow.name}${schedule.selection.length ? ` (steps ${schedule.selection.join(', ')})` : ''}` : `project release of ${schedule.linkIds.length} services`,
      when: schedule.cron ? `cron ${schedule.cron} ${schedule.timeZone}` : `once at ${schedule.runAt?.toISOString() ?? '?'}`,
      enabled: schedule.enabled,
      skipIfIncident: schedule.skipIfIncident,
      nextRunAt: schedule.nextRunAt?.toISOString() ?? null,
      lastRunAt: schedule.lastRunAt?.toISOString() ?? null,
      lastResult: schedule.lastResult,
    })),
  };
}
