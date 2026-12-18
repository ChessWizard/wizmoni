import { Prisma } from '@prisma/client';
import type { FlowDefinition, FlowInput, StepKind } from '@/core/deployflow/model';
import { flowDefinitionSchema, flowInputSchema, graphIssues } from '@/core/deployflow/model';
import type { RunStatus, StepStates } from '@/core/deployflow/run';
import { progress, statesOf } from '@/core/deployflow/run';
import { prisma } from '@/services/db/client';

export class FlowError extends Error {
  constructor(
    readonly key: string,
    readonly detail: string | null = null,
  ) {
    super(key);
    this.name = 'FlowError';
  }
}

export function definitionOf(value: unknown): FlowDefinition | null {
  const parsed = flowDefinitionSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export interface FlowRow {
  id: string;
  name: string;
  description: string;
  steps: number;
  deploys: number;
  outline: { id: string; name: string; kind: StepKind }[];
  updatedAt: number;
  lastRun: { id: string; status: RunStatus; startedAt: number; endedAt: number | null } | null;
  schedules: number;
}

export interface FlowDetail extends FlowRow {
  definition: FlowDefinition;
}

export interface RunRow {
  id: string;
  flowId: string | null;
  name: string;
  status: RunStatus;
  trigger: string;
  partial: boolean;
  startedAt: number;
  endedAt: number | null;
  startedBy: string | null;
  done: number;
  total: number;
}

export async function listFlows(projectId: string): Promise<FlowRow[]> {
  const rows = await prisma.deployFlow.findMany({
    where: { projectId },
    orderBy: { name: 'asc' },
    include: { runs: { orderBy: { startedAt: 'desc' }, take: 1, select: { id: true, status: true, startedAt: true, endedAt: true } }, _count: { select: { schedules: true } } },
  });
  return rows.map((row) => {
    const definition = definitionOf(row.definition);
    const last = row.runs[0];
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      steps: definition?.steps.length ?? 0,
      deploys: definition?.steps.filter((step) => step.kind === 'deploy').length ?? 0,
      outline: definition?.steps.map((step) => ({ id: step.id, name: step.name, kind: step.kind })) ?? [],
      updatedAt: row.updatedAt.getTime(),
      lastRun: last ? { id: last.id, status: last.status as RunStatus, startedAt: last.startedAt.getTime(), endedAt: last.endedAt?.getTime() ?? null } : null,
      schedules: row._count.schedules,
    };
  });
}

export async function flowDetail(projectId: string, id: string): Promise<FlowDetail | null> {
  const rows = await listFlows(projectId);
  const row = rows.find((item) => item.id === id);
  if (!row) return null;
  const stored = await prisma.deployFlow.findUnique({ where: { id }, select: { definition: true } });
  const definition = definitionOf(stored?.definition);
  if (!definition) return null;
  return { ...row, definition };
}

export async function saveFlow(projectId: string, id: string | null, input: FlowInput, userId: string | null): Promise<{ id: string; name: string }> {
  const parsed = flowInputSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new FlowError(issue?.message.startsWith('deployflow.') ? issue.message : 'deployflow.error.invalid', issue?.path.join('.') || null);
  }
  const graph = graphIssues(parsed.data.definition.steps);
  if (graph.length) throw new FlowError(graph[0].key, graph[0].other ? `${graph[0].step}: ${graph[0].other}` : graph[0].step);
  const data = { name: parsed.data.name, description: parsed.data.description, definition: parsed.data.definition as unknown as Prisma.InputJsonValue, updatedById: userId };
  try {
    if (id) {
      const found = await prisma.deployFlow.findFirst({ where: { id, projectId }, select: { id: true } });
      if (!found) throw new FlowError('deployflow.error.missing');
      const row = await prisma.deployFlow.update({ where: { id }, data, select: { id: true, name: true } });
      return row;
    }
    return await prisma.deployFlow.create({ data: { ...data, projectId, createdById: userId }, select: { id: true, name: true } });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new FlowError('deployflow.error.nameTaken');
    throw error;
  }
}

export async function deleteFlow(projectId: string, id: string): Promise<{ name: string } | null> {
  const row = await prisma.deployFlow.findFirst({ where: { id, projectId }, select: { id: true, name: true } });
  if (!row) return null;
  const running = await prisma.deployFlowRun.count({ where: { flowId: id, status: 'running' } });
  if (running) throw new FlowError('deployflow.error.running');
  await prisma.deployFlow.delete({ where: { id } });
  return { name: row.name };
}

export async function listRuns(projectId: string, options: { flowId?: string | null; take?: number } = {}): Promise<RunRow[]> {
  const rows = await prisma.deployFlowRun.findMany({
    where: { projectId, ...(options.flowId ? { flowId: options.flowId } : {}) },
    orderBy: { startedAt: 'desc' },
    take: options.take ?? 20,
  });
  const people = await prisma.user.findMany({ where: { id: { in: rows.map((row) => row.startedById).filter((value): value is string => Boolean(value)) } }, select: { id: true, name: true } });
  return rows.map((row) => {
    const definition = definitionOf(row.definition);
    const states: StepStates = definition ? statesOf(row.steps, definition) : {};
    const count = progress(states, row.selection);
    return {
      id: row.id,
      flowId: row.flowId,
      name: row.name,
      status: row.status as RunStatus,
      trigger: row.trigger,
      partial: row.selection.length > 0,
      startedAt: row.startedAt.getTime(),
      endedAt: row.endedAt?.getTime() ?? null,
      startedBy: people.find((person) => person.id === row.startedById)?.name ?? null,
      done: count.done,
      total: count.total,
    };
  });
}
