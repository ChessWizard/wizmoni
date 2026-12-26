'use server';

import { after } from 'next/server';
import { z } from 'zod';
import { liveTestSchema, personInputSchema, testMoveSchema, testNumberSchema } from '@/core/botflow/live';
import type { LiveTestInput, PersonInput, TestMove, TestNumberInput, TestView } from '@/core/botflow/live';
import type { FlowView } from '@/core/botflow/model';
import { linkedFlows } from '@/core/botflow/model';
import { partProblem } from '@/core/botflow/part';
import { describeError } from '@/core/format/errors';
import type { FormResult } from '@/features/settings/actions';
import { audit } from '@/services/audit/log';
import { requireAnyFeature, requireFeature } from '@/services/auth/guard';
import { channelById } from '@/services/bots/channels';
import { closureOf, flowViewOf } from '@/services/bots/flow-views';
import { FlowProblem, botFlows } from '@/services/bots/flows';
import { botById } from '@/services/bots/repo';
import type { TestNumber, TestTarget } from '@/services/bots/tests';
import { createTest, deleteTest, deleteTestNumber, liveTest, recentTests, saveTestNumbers, testNumbers, testTargets } from '@/services/bots/tests';
import { whatsappLink } from '@/services/whatsapp/link';
import { answerTarget, finishTest, launchTest, moveTarget } from './whatsapp/live-test';

type Failure = { error: string; detail?: string };

function issueOf(error: z.ZodError): string {
  const message = error.issues[0]?.message ?? '';
  return message.startsWith('botflow.') ? message : 'botflow.error.invalid';
}

function later(label: string, work: () => Promise<unknown>): void {
  after(async () => {
    try {
      await work();
    } catch (error) {
      console.error(`[wizmoni] ${label}: ${describeError(error)}`);
    }
  });
}

export async function testFlowsAction(botId: string): Promise<FlowView[]> {
  await requireAnyFeature(['bots.try', 'bots.try.live', 'bots.flows.edit']);
  return (await botFlows(botId)).map(flowViewOf);
}

export interface TestDesk {
  numbers: TestNumber[];
  tests: TestView[];
}

export async function testDeskAction(botId: string): Promise<TestDesk> {
  await requireFeature('bots.try.live');
  const [numbers, tests] = await Promise.all([testNumbers(botId), recentTests(botId)]);
  return { numbers, tests };
}

export async function startLiveTestAction(botId: string, input: LiveTestInput): Promise<{ id: string } | Failure> {
  const user = await requireFeature(input?.draft ? ['bots.try.live', 'bots.flows.edit'] : 'bots.try.live');
  const bot = await botById(botId);
  if (!bot) return { error: 'bots.error.missing' };
  const parsed = liveTestSchema.safeParse(input);
  if (!parsed.success) return { error: issueOf(parsed.error) };
  const { channelId, start, parts, draft, numbers, values, keep } = parsed.data;
  const channel = await channelById(channelId);
  const link = channel?.botId === botId ? whatsappLink(channel) : null;
  if (!link) return { error: 'botflow.live.error.channel' };
  const records = (await botFlows(botId)).map((record) => (draft?.id === record.id ? { ...record, ...draft.form } : record));
  const flows = new Map(records.map((record) => [record.id, flowViewOf(record)]));
  for (const part of parts) {
    const flow = flows.get(part.flow);
    if (!flow) return { error: 'botflow.live.error.gone' };
    const problem = partProblem(flow.definition, part);
    if (problem) return { error: `botflow.live.error.part.${problem}`, detail: flow.name };
  }
  const chosen = [...new Set(parts.map((part) => part.flow))].flatMap((flow) => flows.get(flow) ?? []);
  const linked = closureOf(records, chosen.flatMap((flow) => linkedFlows(flow.definition)), '');
  const snapshot = new Map([...linked, ...chosen].map((flow) => [flow.id, flow]));
  if (keep) {
    try {
      await saveTestNumbers(botId, numbers);
    } catch (error) {
      if (error instanceof FlowProblem) return { error: error.message };
      throw error;
    }
  }
  const id = await createTest({ botId, channelId, start, parts, flows: [...snapshot.values()], numbers, values, userId: user.id });
  await audit('bots.flow.tested', { bot: bot.name, flows: chosen.map((flow) => flow.name), numbers: numbers.length, start, via: link.via }, { userId: user.id });
  if (start === 'now') later(`bot test ${id}`, () => launchTest(id));
  return { id };
}

async function seatsOf(botId: string, testId: string, targets: unknown): Promise<TestTarget[] | null> {
  const test = await liveTest(z.string().max(64).parse(testId));
  if (!test?.active || test.botId !== botId) return null;
  const wanted = targets === 'all' ? null : new Set(z.array(z.string().max(64)).max(100).parse(targets));
  return (await testTargets(test.id)).filter((target) => !wanted || wanted.has(target.id));
}

export async function moveTestAction(botId: string, testId: string, targets: string[] | 'all', move: TestMove): Promise<FormResult> {
  const user = await requireFeature('bots.try.live');
  const parsed = testMoveSchema.safeParse(move);
  if (!parsed.success) return { error: 'botflow.error.invalid' };
  const [bot, seats] = await Promise.all([botById(botId), seatsOf(botId, testId, targets)]);
  if (!bot || !seats?.length) return { error: 'botflow.live.error.over' };
  if (parsed.data.type === 'start') await audit('bots.flow.tested', { bot: bot.name, test: testId, part: parsed.data.part + 1, numbers: seats.length, start: 'again' }, { userId: user.id });
  later(`bot test ${testId}`, () => Promise.all(seats.map((seat) => moveTarget(seat.id, parsed.data))));
  return { ok: 'form.saved' };
}

export async function answerTestAction(botId: string, testId: string, targetId: string, input: PersonInput): Promise<FormResult> {
  await requireFeature('bots.try.live');
  const parsed = personInputSchema.safeParse(input);
  if (!parsed.success) return { error: 'botflow.error.invalid' };
  const seats = await seatsOf(botId, testId, [targetId]);
  if (!seats?.length) return { error: 'botflow.live.error.over' };
  later(`bot test ${testId}`, () => answerTarget(targetId, parsed.data));
  return { ok: 'form.saved' };
}

export async function endTestAction(botId: string, testId: string): Promise<FormResult> {
  const user = await requireFeature('bots.try.live');
  const bot = await botById(botId);
  if (!bot || !(await finishTest(botId, String(testId)))) return { error: 'botflow.live.error.over' };
  await audit('bots.flow.test.ended', { bot: bot.name, test: testId }, { userId: user.id });
  return { ok: 'botflow.live.ended' };
}

export async function deleteTestAction(botId: string, testId: string): Promise<FormResult> {
  const user = await requireFeature('bots.try.live');
  await finishTest(botId, String(testId));
  if (!(await deleteTest(botId, String(testId)))) return { error: 'botflow.live.error.over' };
  await audit('bots.flow.test.deleted', { test: testId }, { userId: user.id });
  return { ok: 'botflow.live.deleted' };
}

export async function saveTestNumberAction(botId: string, input: TestNumberInput): Promise<{ numbers: TestNumber[] } | Failure> {
  const user = await requireFeature('bots.try.live');
  const bot = await botById(botId);
  if (!bot) return { error: 'bots.error.missing' };
  const parsed = testNumberSchema.safeParse(input);
  if (!parsed.success) return { error: issueOf(parsed.error) };
  try {
    await saveTestNumbers(botId, [parsed.data]);
  } catch (error) {
    if (error instanceof FlowProblem) return { error: error.message };
    throw error;
  }
  await audit('bots.flow.number.saved', { bot: bot.name, name: parsed.data.name }, { userId: user.id });
  return { numbers: await testNumbers(botId) };
}

export async function deleteTestNumberAction(botId: string, id: string): Promise<{ numbers: TestNumber[] } | Failure> {
  const user = await requireFeature('bots.try.live');
  const bot = await botById(botId);
  if (!bot || !(await deleteTestNumber(botId, String(id)))) return { error: 'botflow.live.error.number' };
  await audit('bots.flow.number.deleted', { bot: bot.name }, { userId: user.id });
  return { numbers: await testNumbers(botId) };
}
