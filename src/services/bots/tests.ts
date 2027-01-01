import type { BotTest, BotTestTarget, Prisma } from '@prisma/client';
import type { FlowState } from '@/core/botflow/engine';
import { readKey } from '@/core/botflow/engine';
import type { TargetState, TestEntry, TestNumberInput, TestPartView, TestStart, TestTalk, TestTargetView, TestView } from '@/core/botflow/live';
import { MAX_TEST_NUMBERS, TEST_HOURS, TEST_STARTS, isTargetState, targetOver } from '@/core/botflow/live';
import type { OutMessage } from '@/core/botflow/message';
import type { FlowDefinition, FlowView, StepOf } from '@/core/botflow/model';
import { formOf, stepById } from '@/core/botflow/model';
import type { FlowPart } from '@/core/botflow/part';
import { flowPartSchema, partOf } from '@/core/botflow/part';
import { isDeliveryState } from '@/core/whatsapp/events';
import { numberLabel, whatsappStoredSchema } from '@/core/whatsapp/model';
import { prisma } from '@/services/db/client';
import { channelSettings } from './channels';
import { FlowProblem, definitionOf } from './flows';

const KEEP_TESTS = 30;
const MAX_ENTRIES = 400;

export interface LiveTest {
  id: string;
  botId: string;
  channelId: string;
  active: boolean;
  start: TestStart;
  parts: FlowPart[];
  flows: FlowView[];
  values: Record<string, string>;
  createdById: string | null;
  createdAt: number;
  endsAt: number;
  endedAt: number | null;
}

export interface TestTarget {
  id: string;
  testId: string;
  name: string;
  phone: string;
  userId: string | null;
  state: TargetState;
  part: number;
  error: string | null;
  conversationId: string | null;
}

export interface TestSeat {
  test: LiveTest;
  target: TestTarget;
}

function readParts(value: Prisma.JsonValue): FlowPart[] {
  return Array.isArray(value) ? value.flatMap((item) => flowPartSchema.safeParse(item).data ?? []) : [];
}

function readFlows(value: Prisma.JsonValue): FlowView[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const row = item as { id?: unknown; name?: unknown; description?: unknown; definition?: unknown } | null;
    const definition = row ? definitionOf(row.definition) : null;
    return row && definition && typeof row.id === 'string' ? [{ id: row.id, name: String(row.name ?? ''), description: String(row.description ?? ''), definition }] : [];
  });
}

function testOf(row: BotTest, now = Date.now()): LiveTest {
  const values = row.values && typeof row.values === 'object' && !Array.isArray(row.values) ? Object.entries(row.values).flatMap(([name, value]) => (typeof value === 'string' ? [[name, value] as const] : [])) : [];
  return {
    id: row.id,
    botId: row.botId,
    channelId: row.channelId,
    active: row.status === 'active' && row.endsAt.getTime() > now,
    start: (TEST_STARTS as readonly string[]).includes(row.start) ? (row.start as TestStart) : 'now',
    parts: readParts(row.parts),
    flows: readFlows(row.flows),
    values: Object.fromEntries(values),
    createdById: row.createdById,
    createdAt: row.createdAt.getTime(),
    endsAt: row.endsAt.getTime(),
    endedAt: row.endedAt?.getTime() ?? null,
  };
}

function targetOf(row: BotTestTarget): TestTarget {
  return { id: row.id, testId: row.testId, name: row.name, phone: row.phone, userId: row.userId, state: isTargetState(row.status) ? row.status : 'failed', part: row.part, error: row.error, conversationId: row.conversationId };
}

export function testFlows(test: Pick<LiveTest, 'parts' | 'flows'>, part: number, live: ReadonlyMap<string, FlowView>): Map<string, FlowView> {
  const out = new Map<string, FlowView>();
  for (const [id, flow] of live) out.set(id, { ...flow, closed: null });
  for (const flow of test.flows) out.set(flow.id, flow);
  const current = test.parts[part];
  const flow = current ? out.get(current.flow) : undefined;
  if (current && flow) out.set(flow.id, { ...flow, definition: partOf(flow.definition, current) });
  return out;
}

export function testKey(targetId: string): string {
  return `test:${targetId}`;
}

export function testConversationKey(testId: string, phone: string): string {
  return `test:${testId}:${phone}`;
}

export async function liveTest(id: string): Promise<LiveTest | null> {
  const row = await prisma.botTest.findUnique({ where: { id } });
  return row ? testOf(row) : null;
}

export async function botOfTest(id: string): Promise<string | null> {
  return (await prisma.botTest.findUnique({ where: { id }, select: { botId: true } }))?.botId ?? null;
}

export async function testTargets(testId: string): Promise<TestTarget[]> {
  const rows = await prisma.botTestTarget.findMany({ where: { testId }, orderBy: [{ position: 'asc' }, { id: 'asc' }] });
  return rows.map(targetOf);
}

export async function testSeat(targetId: string): Promise<TestSeat | null> {
  const row = await prisma.botTestTarget.findUnique({ where: { id: targetId }, include: { test: true } });
  return row ? { test: testOf(row.test), target: targetOf(row) } : null;
}

export async function seatOfConversation(conversationId: string): Promise<TestSeat | null> {
  const row = await prisma.botTestTarget.findUnique({ where: { conversationId }, include: { test: true } });
  return row ? { test: testOf(row.test), target: targetOf(row) } : null;
}

export async function hasActiveTest(channelId: string, now = Date.now()): Promise<boolean> {
  return Boolean(await prisma.botTest.findFirst({ where: { channelId, status: 'active', endsAt: { gt: new Date(now) } }, select: { id: true } }));
}

export async function seatFor(channelId: string, person: { from: string | null; waId: string | null; userId: string | null }, now = Date.now()): Promise<TestSeat | null> {
  const phones = [person.from, person.waId].flatMap((value) => (value ? [value.replace(/\D/g, '')] : [])).filter(Boolean);
  if (!phones.length && !person.userId) return null;
  const row = await prisma.botTestTarget.findFirst({
    where: { test: { channelId, status: 'active', endsAt: { gt: new Date(now) } }, OR: [...(phones.length ? [{ phone: { in: phones } }] : []), ...(person.userId ? [{ userId: person.userId }] : [])] },
    orderBy: { createdAt: 'desc' },
    include: { test: true },
  });
  return row ? { test: testOf(row.test, now), target: targetOf(row) } : null;
}

export async function setTarget(id: string, change: { state?: TargetState; part?: number; error?: string | null; conversationId?: string; userId?: string; heardAt?: Date }): Promise<void> {
  const { state, error, ...rest } = change;
  await prisma.botTestTarget.updateMany({ where: { id }, data: { ...rest, ...(state ? { status: state } : {}), ...(error !== undefined ? { error: error?.slice(0, 2000) ?? null } : {}) } });
}

async function closeTests(where: Prisma.BotTestWhereInput, now: number): Promise<number> {
  const rows = await prisma.botTest.findMany({ where: { ...where, status: 'active' }, select: { id: true } });
  if (!rows.length) return 0;
  const ids = rows.map((row) => row.id);
  const at = new Date(now);
  await prisma.$transaction([
    prisma.botTest.updateMany({ where: { id: { in: ids } }, data: { status: 'ended', endedAt: at } }),
    prisma.botFlowRun.updateMany({ where: { testId: { in: ids }, status: 'active' }, data: { status: 'stopped', wakeAt: null, endedAt: at } }),
    prisma.botTestTarget.updateMany({ where: { testId: { in: ids }, status: { in: ['waiting', 'sending', 'running'] } }, data: { status: 'stopped' } }),
  ]);
  return ids.length;
}

export async function endTest(botId: string, id: string, now = Date.now()): Promise<boolean> {
  return (await closeTests({ id, botId }, now)) > 0;
}

export async function endLateTests(now = Date.now()): Promise<number> {
  return closeTests({ endsAt: { lte: new Date(now) } }, now);
}

export interface NewTest {
  botId: string;
  channelId: string;
  start: TestStart;
  parts: FlowPart[];
  flows: FlowView[];
  numbers: TestNumberInput[];
  values: Record<string, string>;
  userId: string;
}

export async function createTest(input: NewTest, now = Date.now()): Promise<string> {
  await closeTests({ channelId: input.channelId, targets: { some: { phone: { in: input.numbers.map((item) => item.phone) } } } }, now);
  const flows = input.flows.map(({ id, name, description, definition }) => ({ id, name, description: description ?? '', definition }));
  const row = await prisma.botTest.create({
    data: {
      botId: input.botId,
      channelId: input.channelId,
      start: input.start,
      parts: input.parts,
      flows: JSON.parse(JSON.stringify(flows)) as Prisma.InputJsonValue,
      values: input.values,
      createdById: input.userId,
      endsAt: new Date(now + TEST_HOURS * 3_600_000),
      targets: { create: input.numbers.map((item, position) => ({ position, name: item.name, phone: item.phone, status: input.start === 'now' ? 'sending' : 'waiting' })) },
    },
    select: { id: true },
  });
  const old = await prisma.botTest.findMany({ where: { botId: input.botId, status: { not: 'active' } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: KEEP_TESTS, select: { id: true } });
  if (old.length) await prisma.botTest.deleteMany({ where: { id: { in: old.map((item) => item.id) } } });
  return row.id;
}

export async function deleteTest(botId: string, id: string): Promise<boolean> {
  const { count } = await prisma.botTest.deleteMany({ where: { id, botId } });
  return count > 0;
}

function partViews(test: LiveTest): TestPartView[] {
  const flows = new Map(test.flows.map((flow) => [flow.id, flow]));
  const nameOf = (flow: FlowView | undefined, step: string) => (step && flow ? stepById(flow.definition, step)?.name || step : '');
  return test.parts.map((part) => {
    const flow = flows.get(part.flow);
    return { flow: part.flow, name: flow?.name ?? '', from: part.from, fromName: nameOf(flow, part.from), to: part.to, toName: nameOf(flow, part.to) };
  });
}

function channelView(row: { id: string; config: Prisma.JsonValue }): TestView['channel'] {
  const settings = channelSettings(row, whatsappStoredSchema);
  return { id: row.id, phone: settings ? numberLabel(settings).replace(/\D/g, '') : '', via: settings?.via ?? 'meta' };
}

type TestRow = Prisma.BotTestGetPayload<{ include: typeof WITH }>;

const WITH = {
  channel: { select: { id: true, config: true } },
  targets: { orderBy: [{ position: 'asc' }, { id: 'asc' }], include: { conversation: { select: { lastMessageAt: true } } } },
  runs: { orderBy: { startedAt: 'desc' }, select: { conversationId: true, flowId: true, status: true, step: true, state: true } },
} as const satisfies Prisma.BotTestInclude;

function viewOf(row: TestRow, by: string): TestView {
  const test = testOf(row);
  const live = new Map(test.flows.map((flow) => [flow.id, flow]));
  const targets = row.targets.map((item): TestTargetView => {
    const target = targetOf(item);
    const run = row.runs.find((candidate) => candidate.conversationId === target.conversationId);
    const state = (run?.state ?? null) as Partial<FlowState> | null;
    const flow = live.get(state?.flow ?? run?.flowId ?? '');
    const step = flow && run ? stepById(flow.definition, run.step) : null;
    const waiting = run?.status === 'active' && state?.waiting ? { for: state.waiting.for, until: state.waiting.until, flow: state.flow ?? '', step: run.step, ask: step?.kind === 'ask' ? step.type : null } : null;
    return {
      id: target.id,
      name: target.name,
      phone: target.phone,
      state: test.active || targetOver(target.state) ? target.state : 'stopped',
      part: target.part,
      conversationId: target.conversationId,
      step: run?.step ?? '',
      stepName: step?.name || run?.step || '',
      flowName: flow?.name ?? '',
      waiting: !test.active || targetOver(target.state) ? null : waiting,
      error: target.error,
      lastAt: item.conversation?.lastMessageAt.getTime() ?? null,
      failed: 0,
    };
  });
  return { id: test.id, botId: test.botId, active: test.active, start: test.start, channel: channelView(row.channel), parts: partViews(test), targets, by, createdAt: test.createdAt, endsAt: test.endsAt, endedAt: test.endedAt };
}

export async function testView(id: string): Promise<TestView | null> {
  const row = await prisma.botTest.findUnique({ where: { id }, include: WITH });
  if (!row) return null;
  const by = row.createdById ? await prisma.user.findUnique({ where: { id: row.createdById }, select: { name: true } }) : null;
  const view = viewOf(row, by?.name ?? '');
  const ids = row.targets.flatMap((target) => (target.conversationId ? [target.conversationId] : []));
  const failed = ids.length ? await prisma.botMessage.groupBy({ by: ['conversationId'], where: { conversationId: { in: ids }, role: 'bot', meta: { path: ['delivery'], equals: 'failed' } }, _count: { _all: true } }) : [];
  for (const [index, target] of row.targets.entries()) view.targets[index].failed = failed.find((item) => item.conversationId === target.conversationId)?._count._all ?? 0;
  return view;
}

export async function recentTests(botId: string, take = 10): Promise<TestView[]> {
  const rows = await prisma.botTest.findMany({ where: { botId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take, include: WITH });
  const ids = [...new Set(rows.flatMap((row) => (row.createdById ? [row.createdById] : [])))];
  const people = new Map((await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((user) => [user.id, user.name]));
  return rows.map((row) => viewOf(row, people.get(row.createdById ?? '') ?? ''));
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function formFor(out: OutMessage | null, flows: ReadonlyMap<string, FlowDefinition>): StepOf<'form'> | null {
  const token = out?.type === 'form' ? out.token : out?.type === 'template' ? (out.buttons.find((button) => button.type === 'form')?.token ?? '') : '';
  const key = token ? readKey(token) : null;
  const definition = key ? flows.get(key.flow) : undefined;
  const step = key && definition ? stepById(definition, key.step) : null;
  return step && definition ? formOf(definition, step) : null;
}

export async function testTalk(testId: string, targetId: string): Promise<TestTalk | null> {
  const row = await prisma.botTestTarget.findFirst({ where: { id: targetId, testId }, include: { test: { select: { flows: true } } } });
  if (!row) return null;
  if (!row.conversationId) return { target: row.id, entries: [], values: [], more: false };
  const [messages, run] = await Promise.all([
    prisma.botMessage.findMany({ where: { conversationId: row.conversationId }, orderBy: { id: 'desc' }, take: MAX_ENTRIES + 1 }),
    prisma.botFlowRun.findFirst({ where: { conversationId: row.conversationId }, orderBy: { startedAt: 'desc' }, select: { state: true } }),
  ]);
  const flows = new Map(readFlows(row.test.flows).map((flow) => [flow.id, flow.definition]));
  const entries = messages
    .slice(0, MAX_ENTRIES)
    .reverse()
    .map((message): TestEntry => {
      const meta = record(message.meta);
      const at = record(meta.at);
      const place = record(meta.place);
      const full = meta.full && typeof record(meta.full).type === 'string' ? (meta.full as unknown as OutMessage) : null;
      const from = message.role === 'user' ? 'person' : message.role === 'bot' ? 'bot' : message.role === 'agent' ? 'team' : 'note';
      const out = from === 'bot' || from === 'team' ? (full ?? { type: 'text' as const, text: message.text }) : null;
      return {
        id: message.id,
        from,
        at: message.createdAt.getTime(),
        text: message.text,
        author: message.author,
        out,
        flow: typeof at.flow === 'string' ? at.flow : '',
        step: typeof at.step === 'string' ? at.step : '',
        place: typeof place.flow === 'string' && typeof place.step === 'string' ? { flow: place.flow, step: place.step } : null,
        event: typeof meta.event === 'string' ? meta.event : null,
        panel: meta.via === 'panel',
        delivery: isDeliveryState(meta.delivery) ? { state: meta.delivery, at: typeof meta.deliveryAt === 'number' ? meta.deliveryAt : null, error: typeof meta.deliveryError === 'string' ? meta.deliveryError : null } : null,
        form: formFor(full, flows),
      };
    });
  const vars = record(record(run?.state).vars);
  const values = Object.entries(vars).flatMap(([name, value]) => (typeof value === 'string' && value !== '' ? [{ name, value }] : []));
  return { target: row.id, entries, values: values.sort((a, b) => a.name.localeCompare(b.name)), more: messages.length > MAX_ENTRIES };
}

export interface TestNumber {
  id: string;
  name: string;
  phone: string;
  heard: Record<string, number>;
}

async function lastHeard(botId: string, phones: readonly string[]): Promise<Map<string, Record<string, number>>> {
  const out = new Map<string, Record<string, number>>();
  if (!phones.length) return out;
  const put = (phone: string, channelId: string | null, at: Date | null | undefined) => {
    if (at && channelId) out.set(phone, { ...out.get(phone), [channelId]: Math.max(out.get(phone)?.[channelId] ?? 0, at.getTime()) });
  };
  const [talks, targets] = await Promise.all([
    prisma.botConversation.findMany({
      where: { botId, provider: 'whatsapp', testId: null, contactKey: { in: [...phones] } },
      select: { contactKey: true, channelId: true, messages: { where: { role: 'user' }, orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true } } },
    }),
    prisma.botTestTarget.findMany({ where: { phone: { in: [...phones] }, heardAt: { not: null }, test: { botId } }, orderBy: { heardAt: 'desc' }, distinct: ['phone', 'testId'], take: 500, select: { phone: true, heardAt: true, test: { select: { channelId: true } } } }),
  ]);
  for (const talk of talks) put(talk.contactKey, talk.channelId, talk.messages[0]?.createdAt);
  for (const target of targets) put(target.phone, target.test.channelId, target.heardAt);
  return out;
}

export async function testNumbers(botId: string): Promise<TestNumber[]> {
  const rows = await prisma.botTestNumber.findMany({ where: { botId }, orderBy: [{ name: 'asc' }, { createdAt: 'asc' }] });
  const heard = await lastHeard(botId, rows.map((row) => row.phone));
  return rows.map((row) => ({ id: row.id, name: row.name, phone: row.phone, heard: heard.get(row.phone) ?? {} }));
}

export async function saveTestNumbers(botId: string, numbers: readonly TestNumberInput[]): Promise<void> {
  const have = new Set((await prisma.botTestNumber.findMany({ where: { botId }, select: { phone: true } })).map((row) => row.phone));
  const added = numbers.filter((item) => !have.has(item.phone));
  if (have.size + added.length > MAX_TEST_NUMBERS) throw new FlowProblem('botflow.live.error.saved');
  await prisma.$transaction(
    numbers.map((item) => prisma.botTestNumber.upsert({ where: { botId_phone: { botId, phone: item.phone } }, create: { botId, name: item.name, phone: item.phone }, update: item.name ? { name: item.name } : {} })),
  );
}

export async function deleteTestNumber(botId: string, id: string): Promise<boolean> {
  const { count } = await prisma.botTestNumber.deleteMany({ where: { id, botId } });
  return count > 0;
}
