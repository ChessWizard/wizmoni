import { Prisma } from '@prisma/client';
import type { BotFlow, BotFlowRun } from '@prisma/client';
import type { FlowRun, FlowState, RunStatus } from '@/core/botflow/engine';
import { RUN_STATUSES } from '@/core/botflow/engine';
import type { FlowDefinition, FlowForm, FlowView } from '@/core/botflow/model';
import { FLOW_NAME_MAX, MAX_FLOWS, MAX_FLOW_BYTES, emptyFlow, flowDefinitionSchema, secretVariables, shapeOf, stepById } from '@/core/botflow/model';
import { relink } from '@/core/botflow/plan';
import type { FlowTiming } from '@/core/botflow/schedule';
import { closedOf, flowTimingSchema, timingOf } from '@/core/botflow/schedule';
import { freeName } from '@/core/bots/transfer';
import { decryptJson, decryptSecret, encryptJson, encryptSecret } from '@/services/auth/crypto';
import { prisma } from '@/services/db/client';

export const RUN_STARTS = ['word', 'button', 'claude', 'menu', 'form', 'test'] as const;
export type RunStart = (typeof RUN_STARTS)[number];

export const STATS_DAYS = 30;

export class FlowProblem extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FlowProblem';
  }
}

export interface FlowRecord {
  id: string;
  botId: string;
  name: string;
  description: string;
  enabled: boolean;
  timing: FlowTiming;
  position: number;
  definition: FlowDefinition;
  revision: number;
  version: number;
  changed: boolean;
  publishedAt: number | null;
  updatedAt: number;
}

export function definitionOf(value: unknown): FlowDefinition | null {
  const parsed = flowDefinitionSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function flowRecord(row: BotFlow): FlowRecord {
  const definition = definitionOf(row.definition) ?? emptyFlow();
  const live = row.live === null ? null : definitionOf(row.live);
  return {
    id: row.id,
    botId: row.botId,
    name: row.name,
    description: row.description,
    enabled: row.enabled,
    timing: timingOf(row.timing),
    position: row.position,
    definition,
    revision: row.revision,
    version: row.version,
    changed: !live || shapeOf(live) !== shapeOf(definition),
    publishedAt: row.publishedAt?.getTime() ?? null,
    updatedAt: row.updatedAt.getTime(),
  };
}

export async function botFlows(botId: string): Promise<FlowRecord[]> {
  const rows = await prisma.botFlow.findMany({ where: { botId }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] });
  return rows.map(flowRecord);
}

export async function flowById(botId: string, id: string): Promise<FlowRecord | null> {
  const row = await prisma.botFlow.findFirst({ where: { id, botId } });
  return row ? flowRecord(row) : null;
}

export async function liveFlows(botId: string, now = Date.now()): Promise<Map<string, FlowView>> {
  const rows = await prisma.botFlow.findMany({ where: { botId, enabled: true, live: { not: Prisma.DbNull } }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], select: { id: true, name: true, description: true, live: true, timing: true } });
  const out = new Map<string, FlowView>();
  for (const row of rows) {
    const definition = definitionOf(row.live);
    if (definition) out.set(row.id, { id: row.id, name: row.name, description: row.description, definition, closed: closedOf(timingOf(row.timing), now) });
  }
  return out;
}

export async function hasLiveFlows(botId: string): Promise<boolean> {
  return (await prisma.botFlow.count({ where: { botId, enabled: true, live: { not: Prisma.DbNull } } })) > 0;
}

function stored(definition: FlowDefinition): Prisma.InputJsonObject {
  const json = JSON.stringify(definition);
  if (Buffer.byteLength(json) > MAX_FLOW_BYTES) throw new FlowProblem('botflow.error.size');
  if (json.includes('\\u0000')) throw new FlowProblem('botflow.error.invalid');
  return JSON.parse(json) as Prisma.InputJsonObject;
}

export async function freeFlowName(botId: string, wanted: string, taken: ReadonlySet<string> = new Set()): Promise<string> {
  const rows = await prisma.botFlow.findMany({ where: { botId }, select: { name: true } });
  const used = new Set([...rows.map((row) => row.name), ...taken].map((name) => name.toLowerCase()));
  const base = wanted.trim().slice(0, FLOW_NAME_MAX) || 'Flow';
  if (!used.has(base.toLowerCase())) return base;
  for (let index = 2; ; index += 1) {
    const tail = ` ${index}`;
    const candidate = `${base.slice(0, FLOW_NAME_MAX - tail.length)}${tail}`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}

export async function createFlows(botId: string, forms: readonly FlowForm[], actorId: string, link: (forms: readonly FlowForm[], ids: readonly string[]) => readonly FlowForm[] = (list) => list): Promise<FlowRecord[]> {
  const count = await prisma.botFlow.count({ where: { botId } });
  if (count + forms.length > MAX_FLOWS) throw new FlowProblem('botflow.error.count');
  const names = new Set<string>();
  const named: FlowForm[] = [];
  for (const form of forms) {
    const name = await freeFlowName(botId, form.name, names);
    names.add(name);
    named.push({ ...form, name });
  }
  const last = await prisma.botFlow.aggregate({ where: { botId }, _max: { position: true } });
  const first = (last._max.position ?? -1) + 1;
  return prisma.$transaction(async (tx) => {
    const rows: BotFlow[] = [];
    for (const [index, form] of named.entries()) rows.push(await tx.botFlow.create({ data: { botId, name: form.name, description: form.description, definition: stored(form.definition), position: first + index, createdById: actorId } }));
    const linked = link(named, rows.map((row) => row.id));
    const out: FlowRecord[] = [];
    for (const [index, row] of rows.entries()) out.push(flowRecord(linked[index] === named[index] ? row : await tx.botFlow.update({ where: { id: row.id }, data: { definition: stored(linked[index].definition) } })));
    return out;
  });
}

export async function insertFlows(tx: Prisma.TransactionClient, botId: string, flows: readonly (FlowForm & { timing: FlowTiming })[], actorId: string): Promise<string[]> {
  const names = new Set<string>();
  const ids: string[] = [];
  for (const [position, flow] of flows.entries()) {
    const name = freeName(flow.name, names, FLOW_NAME_MAX);
    names.add(name.toLocaleLowerCase('en'));
    const row = await tx.botFlow.create({ data: { botId, name, description: flow.description, definition: stored(flow.definition), timing: { ...flow.timing, pause: null }, position, createdById: actorId } });
    ids.push(row.id);
  }
  const places = new Map(ids.map((id, index) => [`#${index + 1}`, id]));
  for (const [index, flow] of flows.entries()) {
    if (flow.definition.steps.some((step) => step.kind === 'flow' && places.has(step.flow))) await tx.botFlow.update({ where: { id: ids[index] }, data: { definition: stored(relink(flow.definition, places)) } });
  }
  return ids;
}

export async function releaseFlow(botId: string, id: string, definition: FlowDefinition, enabled: boolean): Promise<void> {
  await prisma.botFlow.updateMany({ where: { id, botId }, data: { live: stored(definition), version: { increment: 1 }, publishedAt: new Date(), enabled } });
}

export async function flowNameTaken(botId: string, name: string, exceptId: string): Promise<boolean> {
  return Boolean(await prisma.botFlow.findFirst({ where: { botId, name: { equals: name, mode: 'insensitive' }, id: { not: exceptId } }, select: { id: true } }));
}

export async function saveFlow(botId: string, id: string, form: FlowForm, revision: number): Promise<FlowRecord> {
  if (await flowNameTaken(botId, form.name, id)) throw new FlowProblem('botflow.error.nameTaken');
  const { count } = await prisma.botFlow.updateMany({ where: { id, botId, revision }, data: { name: form.name, description: form.description, definition: stored(form.definition), revision: { increment: 1 } } });
  const saved = await flowById(botId, id);
  if (!saved) throw new FlowProblem('botflow.error.missing');
  if (!count) throw new FlowProblem('botflow.error.changed');
  return saved;
}

export async function publishFlow(botId: string, id: string, revision: number): Promise<FlowRecord> {
  const current = await flowById(botId, id);
  if (!current) throw new FlowProblem('botflow.error.missing');
  const { count } = await prisma.botFlow.updateMany({ where: { id, botId, revision }, data: { live: stored(current.definition), version: { increment: 1 }, publishedAt: new Date() } });
  if (!count) throw new FlowProblem('botflow.error.changed');
  return (await flowById(botId, id)) as FlowRecord;
}

export async function restoreFlow(botId: string, id: string): Promise<FlowRecord> {
  const row = await prisma.botFlow.findFirst({ where: { id, botId } });
  const live = row && row.live !== null ? definitionOf(row.live) : null;
  if (!row || !live) throw new FlowProblem('botflow.error.unpublished');
  return flowRecord(await prisma.botFlow.update({ where: { id }, data: { definition: stored(live), revision: { increment: 1 } } }));
}

export async function setFlowEnabled(botId: string, id: string, enabled: boolean): Promise<FlowRecord> {
  const row = await prisma.botFlow.findFirst({ where: { id, botId } });
  if (!row) throw new FlowProblem('botflow.error.missing');
  if (enabled && row.live === null) throw new FlowProblem('botflow.error.unpublished');
  return flowRecord(await prisma.botFlow.update({ where: { id }, data: { enabled } }));
}

export async function setFlowTiming(botId: string, id: string, change: (timing: FlowTiming) => FlowTiming): Promise<FlowRecord> {
  const row = await prisma.botFlow.findFirst({ where: { id, botId } });
  if (!row) throw new FlowProblem('botflow.error.missing');
  const next = flowTimingSchema.safeParse(change(timingOf(row.timing)));
  if (!next.success) throw new FlowProblem(next.error.issues[0]?.message.startsWith('botflow.') ? next.error.issues[0].message : 'botflow.error.invalid');
  return flowRecord(await prisma.botFlow.update({ where: { id }, data: { timing: next.data } }));
}

export async function deleteFlow(botId: string, id: string): Promise<boolean> {
  const { count } = await prisma.botFlow.deleteMany({ where: { id, botId } });
  return count > 0;
}

export async function moveFlow(botId: string, id: string, direction: -1 | 1): Promise<void> {
  const rows = await prisma.botFlow.findMany({ where: { botId }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], select: { id: true } });
  const order = rows.map((row) => row.id);
  const index = order.indexOf(id);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= order.length) return;
  [order[index], order[target]] = [order[target], order[index]];
  await prisma.$transaction(order.map((flowId, position) => prisma.botFlow.update({ where: { id: flowId }, data: { position } })));
}

export async function copyFlows(tx: Prisma.TransactionClient, fromBotId: string, toBotId: string, actorId: string): Promise<void> {
  const rows = await tx.botFlow.findMany({ where: { botId: fromBotId }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] });
  const ids = new Map<string, string>();
  for (const row of rows) {
    const copy = await tx.botFlow.create({ data: { botId: toBotId, name: row.name, description: row.description, definition: row.definition as Prisma.InputJsonValue, timing: { ...timingOf(row.timing), pause: null }, position: row.position, createdById: actorId } });
    ids.set(row.id, copy.id);
  }
  for (const row of rows) {
    const definition = definitionOf(row.definition);
    if (definition?.steps.some((step) => step.kind === 'flow' && ids.has(step.flow))) await tx.botFlow.update({ where: { id: ids.get(row.id) as string }, data: { definition: stored(relink(definition, ids)) } });
  }
}

export interface FlowSecretView {
  name: string;
  updatedAt: number;
}

export async function flowSecretNames(botId: string): Promise<FlowSecretView[]> {
  const rows = await prisma.botFlowSecret.findMany({ where: { botId }, orderBy: { name: 'asc' }, select: { name: true, updatedAt: true } });
  return rows.map((row) => ({ name: row.name, updatedAt: row.updatedAt.getTime() }));
}

export async function flowSecrets(botId: string): Promise<Map<string, string>> {
  const rows = await prisma.botFlowSecret.findMany({ where: { botId } });
  const out = new Map<string, string>();
  for (const row of rows) {
    const value = decryptSecret(row.value);
    if (value !== null) out.set(row.name, value);
  }
  return out;
}

export async function saveFlowSecret(botId: string, name: string, value: string): Promise<void> {
  const sealed = encryptSecret(value);
  await prisma.botFlowSecret.upsert({ where: { botId_name: { botId, name } }, create: { botId, name, value: sealed }, update: { value: sealed } });
}

export async function deleteFlowSecret(botId: string, name: string): Promise<boolean> {
  const { count } = await prisma.botFlowSecret.deleteMany({ where: { botId, name } });
  return count > 0;
}

export interface FlowContact {
  to: string | null;
  userId: string | null;
  name: string;
  phone: string;
  locale: 'en' | 'tr';
}

export interface StoredRun {
  id: string;
  botId: string;
  flowId: string;
  conversationId: string;
  channelId: string;
  contact: FlowContact;
  testId: string | null;
  testPart: number;
  run: FlowRun;
  wakeAt: number | null;
  updatedAt: number;
}

interface Sealed {
  vars: Record<string, string>;
  code: string;
}

export function storedRun(row: BotFlowRun): StoredRun {
  const state = row.state as unknown as FlowState;
  const sealed = decryptJson<Sealed>(row.sealed);
  const contact = row.contact as unknown as FlowContact;
  return {
    id: row.id,
    botId: row.botId,
    flowId: row.flowId,
    conversationId: row.conversationId,
    channelId: row.channelId,
    contact,
    testId: row.testId,
    testPart: row.testPart,
    run: {
      id: row.id,
      status: (RUN_STATUSES as readonly string[]).includes(row.status) ? (row.status as RunStatus) : 'failed',
      error: row.error,
      state: { ...state, vars: { ...state.vars, ...(sealed?.vars ?? {}) }, check: state.check ? { ...state.check, code: sealed?.code ?? '' } : null },
    },
    wakeAt: row.wakeAt?.getTime() ?? null,
    updatedAt: row.updatedAt.getTime(),
  };
}

function split(run: FlowRun, flows: ReadonlyMap<string, FlowView>): { state: Prisma.InputJsonObject; sealed: string | null } {
  const names = new Set([...flows.values()].flatMap((flow) => [...secretVariables(flow.definition)]));
  const hidden = Object.fromEntries(Object.entries(run.state.vars).filter(([name]) => names.has(name)));
  const open = Object.fromEntries(Object.entries(run.state.vars).filter(([name]) => !names.has(name)));
  const code = run.state.check?.code ?? '';
  const state = { ...run.state, vars: open, check: run.state.check ? { ...run.state.check, code: '' } : null };
  return { state: JSON.parse(JSON.stringify(state).replace(/\\u0000/g, '')) as Prisma.InputJsonObject, sealed: code || Object.keys(hidden).length ? encryptJson({ vars: hidden, code } satisfies Sealed) : null };
}

export async function activeRun(conversationId: string): Promise<StoredRun | null> {
  const row = await prisma.botFlowRun.findFirst({ where: { conversationId, status: 'active' }, orderBy: { updatedAt: 'desc' } });
  return row ? storedRun(row) : null;
}

export async function recentRuns(conversationId: string, since: Date, take = 5): Promise<StoredRun[]> {
  const rows = await prisma.botFlowRun.findMany({ where: { conversationId, updatedAt: { gte: since } }, orderBy: { updatedAt: 'desc' }, take });
  return rows.map(storedRun);
}

export async function runById(id: string): Promise<StoredRun | null> {
  const row = await prisma.botFlowRun.findUnique({ where: { id } });
  return row ? storedRun(row) : null;
}

export async function replaceRuns(conversationId: string, exceptId: string | null = null): Promise<void> {
  await prisma.botFlowRun.updateMany({ where: { conversationId, status: 'active', ...(exceptId ? { id: { not: exceptId } } : {}) }, data: { status: 'replaced', wakeAt: null, endedAt: new Date() } });
}

export async function openRun(input: { botId: string; flowId: string; conversationId: string; channelId: string; contact: FlowContact; startedBy: RunStart; at: number; test?: { id: string; part: number } | null }): Promise<string> {
  await replaceRuns(input.conversationId);
  const row = await prisma.botFlowRun.create({
    data: { botId: input.botId, flowId: input.flowId, conversationId: input.conversationId, channelId: input.channelId, contact: { ...input.contact }, startedBy: input.startedBy, state: {}, startedAt: new Date(input.at), ...(input.test ? { testId: input.test.id, testPart: input.test.part } : {}) },
    select: { id: true },
  });
  return row.id;
}

export async function saveRun(run: FlowRun, flows: ReadonlyMap<string, FlowView>, seenBefore: Readonly<Record<string, number>>, wakeAt: number | null, now: number, counted = true): Promise<void> {
  const { state, sealed } = split(run, flows);
  const at = new Date(now);
  const visits = Object.entries(counted ? run.state.seen : {}).flatMap(([key, count]) => {
    const [flowId, stepId] = key.split(':');
    const added = count - (seenBefore[key] ?? 0);
    return added > 0 && stepId && flows.has(flowId) ? [{ flowId, stepId, added }] : [];
  });
  await prisma.$transaction([
    prisma.botFlowRun.update({
      where: { id: run.id },
      data: { status: run.status, step: run.state.step, state, sealed, error: run.error?.slice(0, 2000) ?? null, wakeAt: wakeAt === null ? null : new Date(wakeAt), endedAt: run.status === 'active' ? null : at },
    }),
    ...visits.map((visit) =>
      prisma.botFlowVisit.upsert({
        where: { runId_flowId_stepId: { runId: run.id, flowId: visit.flowId, stepId: visit.stepId } },
        create: { runId: run.id, flowId: visit.flowId, stepId: visit.stepId, count: visit.added, firstAt: at, lastAt: at },
        update: { count: { increment: visit.added }, lastAt: at },
      }),
    ),
  ]);
}

export async function dueRuns(now: number, take = 50): Promise<{ id: string; wakeAt: Date }[]> {
  const rows = await prisma.botFlowRun.findMany({ where: { status: 'active', wakeAt: { lte: new Date(now) } }, orderBy: { wakeAt: 'asc' }, take, select: { id: true, wakeAt: true } });
  return rows.flatMap((row) => (row.wakeAt ? [{ id: row.id, wakeAt: row.wakeAt }] : []));
}

export async function claimRun(id: string, wakeAt: Date, until: number): Promise<boolean> {
  const { count } = await prisma.botFlowRun.updateMany({ where: { id, status: 'active', wakeAt }, data: { wakeAt: new Date(until) } });
  return count > 0;
}

export async function runAwaiting(channelId: string, externalId: string, failed: boolean): Promise<string | null> {
  const message = await prisma.botMessage.findFirst({ where: { externalId, role: 'bot', conversation: { channelId } }, select: { conversationId: true } });
  if (!message) return null;
  const row = await prisma.botFlowRun.findFirst({ where: { conversationId: message.conversationId, status: { in: failed ? ['active', 'done'] : ['active'] } }, orderBy: { updatedAt: 'desc' }, select: { id: true, state: true } });
  if (!row) return null;
  const state = row.state as { waiting?: { for?: string } | null; sent?: { id?: string } | null };
  const settled = state.sent?.id === externalId && !failed && state.waiting?.for !== 'delivered' && state.waiting?.for !== 'read';
  return settled ? null : row.id;
}

export async function deliveryOf(conversationId: string, externalId: string): Promise<{ state: string | null; at: number | null }> {
  const row = await prisma.botMessage.findUnique({ where: { conversationId_externalId: { conversationId, externalId } }, select: { meta: true } });
  const meta = row?.meta && typeof row.meta === 'object' && !Array.isArray(row.meta) ? (row.meta as Record<string, unknown>) : {};
  return { state: typeof meta.delivery === 'string' ? meta.delivery : null, at: typeof meta.deliveryAt === 'number' ? meta.deliveryAt : null };
}

export interface FlowStats {
  started: number;
  finished: number;
  active: number;
  failed: number;
  lastAt: number | null;
}

export async function flowStats(botId: string | readonly string[], now = Date.now()): Promise<Map<string, FlowStats>> {
  const since = new Date(now - STATS_DAYS * 86_400_000);
  const rows = await prisma.botFlowRun.groupBy({ by: ['flowId', 'status'], where: { botId: typeof botId === 'string' ? botId : { in: [...botId] }, testId: null, startedAt: { gte: since } }, _count: { _all: true }, _max: { startedAt: true } });
  const out = new Map<string, FlowStats>();
  for (const row of rows) {
    const stats = out.get(row.flowId) ?? { started: 0, finished: 0, active: 0, failed: 0, lastAt: null };
    const count = row._count._all;
    stats.started += count;
    if (row.status === 'done') stats.finished += count;
    if (row.status === 'active') stats.active += count;
    if (row.status === 'failed') stats.failed += count;
    stats.lastAt = Math.max(stats.lastAt ?? 0, row._max.startedAt?.getTime() ?? 0) || null;
    out.set(row.flowId, stats);
  }
  return out;
}

export async function flowReach(flowIds: readonly string[], now = Date.now()): Promise<Map<string, Record<string, number>>> {
  const out = new Map<string, Record<string, number>>();
  if (!flowIds.length) return out;
  const rows = await prisma.botFlowVisit.groupBy({ by: ['flowId', 'stepId'], where: { flowId: { in: [...flowIds] }, firstAt: { gte: new Date(now - STATS_DAYS * 86_400_000) } }, _count: { _all: true } });
  for (const row of rows) out.set(row.flowId, { ...out.get(row.flowId), [row.stepId]: row._count._all });
  return out;
}

export async function stepReach(flowId: string, now = Date.now()): Promise<Record<string, number>> {
  return (await flowReach([flowId], now)).get(flowId) ?? {};
}

export interface FlowRunView {
  id: string;
  conversationId: string;
  person: string;
  status: RunStatus;
  startedBy: string;
  step: string;
  stepName: string;
  error: string | null;
  marks: string[];
  values: { name: string; value: string }[];
  steps: number;
  startedAt: number;
  updatedAt: number;
  endedAt: number | null;
}

export async function flowRuns(botId: string, flowId: string, filter: { cursor?: string | null; status?: RunStatus | null; take?: number } = {}): Promise<{ items: FlowRunView[]; next: string | null }> {
  const take = Math.min(1000, Math.max(1, filter.take ?? 25));
  const [rows, flows] = await Promise.all([
    prisma.botFlowRun.findMany({
      where: { botId, flowId, testId: null, ...(filter.status ? { status: filter.status } : {}) },
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      ...(filter.cursor ? { cursor: { id: filter.cursor }, skip: 1 } : {}),
      include: { conversation: { select: { contactName: true } } },
    }),
    prisma.botFlow.findMany({ where: { botId }, select: { id: true, name: true, definition: true, live: true } }),
  ]);
  const known = new Map(flows.map((flow) => [flow.id, definitionOf(flow.live ?? flow.definition)]));
  const items = rows.slice(0, take).map((row): FlowRunView => {
    const state = row.state as unknown as Partial<FlowState>;
    const definition = known.get(state.flow ?? row.flowId) ?? known.get(row.flowId);
    const contact = row.contact as unknown as Partial<FlowContact>;
    return {
      id: row.id,
      conversationId: row.conversationId,
      person: row.conversation.contactName || contact.name || contact.phone || '',
      status: (RUN_STATUSES as readonly string[]).includes(row.status) ? (row.status as RunStatus) : 'failed',
      startedBy: row.startedBy,
      step: row.step,
      stepName: definition ? (stepById(definition, row.step)?.name ?? '') : '',
      error: row.error,
      marks: state.marks ?? [],
      values: Object.entries(state.vars ?? {})
        .filter(([, value]) => value !== '')
        .map(([name, value]) => ({ name, value })),
      steps: Object.keys(state.seen ?? {}).length,
      startedAt: row.startedAt.getTime(),
      updatedAt: row.updatedAt.getTime(),
      endedAt: row.endedAt?.getTime() ?? null,
    };
  });
  return { items, next: rows.length > take ? (items.at(-1)?.id ?? null) : null };
}
