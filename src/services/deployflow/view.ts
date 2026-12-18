import type { FlowDefinition } from '@/core/deployflow/model';
import type { PreflightIssue } from '@/core/deployflow/preflight';
import type { RunStatus, StepStates } from '@/core/deployflow/run';
import { progress, statesOf } from '@/core/deployflow/run';
import { prisma } from '@/services/db/client';
import { definitionOf } from './flows';

export interface StepLabels {
  target: string | null;
  repository: string | null;
  resourceId: string | null;
}

export interface RunView {
  id: string;
  flowId: string | null;
  name: string;
  status: RunStatus;
  trigger: string;
  selection: string[];
  definition: FlowDefinition;
  states: StepStates;
  labels: Record<string, StepLabels>;
  issues: PreflightIssue[];
  error: string | null;
  startedAt: number;
  endedAt: number | null;
  startedBy: string | null;
  people: Record<string, string>;
  done: number;
  total: number;
}

export async function stepLabels(projectId: string, definition: FlowDefinition): Promise<Record<string, StepLabels>> {
  const linkIds = definition.steps.flatMap((step) => (step.kind === 'deploy' ? [step.linkId] : []));
  const scenarioIds = definition.steps.flatMap((step) => (step.kind === 'test' ? [step.scenarioId] : []));
  const resourceIds = definition.steps.flatMap((step) => (step.kind === 'gate' ? [step.resourceId] : []));
  const [links, scenarios, resources] = await Promise.all([
    prisma.repoLink.findMany({ where: { projectId, id: { in: linkIds } }, include: { repository: { select: { owner: true, name: true } }, resource: { select: { id: true, name: true } } } }),
    prisma.testScenario.findMany({ where: { projectId, id: { in: scenarioIds } }, select: { id: true, name: true, resourceId: true } }),
    prisma.resource.findMany({ where: { projectId, id: { in: resourceIds } }, select: { id: true, name: true } }),
  ]);
  const out: Record<string, StepLabels> = {};
  for (const step of definition.steps) {
    if (step.kind === 'deploy') {
      const link = links.find((item) => item.id === step.linkId);
      out[step.id] = { target: link?.resource.name ?? null, repository: link ? `${link.repository.owner}/${link.repository.name}` : null, resourceId: link?.resource.id ?? null };
    } else if (step.kind === 'test') {
      const scenario = scenarios.find((item) => item.id === step.scenarioId);
      out[step.id] = { target: scenario?.name ?? null, repository: null, resourceId: scenario?.resourceId ?? null };
    } else if (step.kind === 'gate') {
      const resource = resources.find((item) => item.id === step.resourceId);
      out[step.id] = { target: resource?.name ?? null, repository: null, resourceId: resource?.id ?? null };
    } else out[step.id] = { target: null, repository: null, resourceId: null };
  }
  return out;
}

export async function runView(projectId: string, runId: string): Promise<RunView | null> {
  const row = await prisma.deployFlowRun.findFirst({ where: { id: runId, projectId } });
  if (!row) return null;
  const definition = definitionOf(row.definition);
  if (!definition) return null;
  const states = statesOf(row.steps, definition);
  const userIds = new Set<string>([...(row.startedById ? [row.startedById] : []), ...Object.values(states).flatMap((state) => (state.decidedBy ? [state.decidedBy] : []))]);
  const [labels, people] = await Promise.all([stepLabels(projectId, definition), prisma.user.findMany({ where: { id: { in: [...userIds] } }, select: { id: true, name: true } })]);
  const names = Object.fromEntries(people.map((person) => [person.id, person.name]));
  const count = progress(states, row.selection);
  return {
    id: row.id,
    flowId: row.flowId,
    name: row.name,
    status: row.status as RunStatus,
    trigger: row.trigger,
    selection: row.selection,
    definition,
    states,
    labels,
    issues: Array.isArray(row.preflight) ? (row.preflight as unknown as PreflightIssue[]) : [],
    error: row.error,
    startedAt: row.startedAt.getTime(),
    endedAt: row.endedAt?.getTime() ?? null,
    startedBy: row.startedById ? (names[row.startedById] ?? null) : null,
    people: names,
    done: count.done,
    total: count.total,
  };
}
