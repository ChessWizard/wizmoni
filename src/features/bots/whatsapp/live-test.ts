import { randomUUID } from 'node:crypto';
import type { PersonInput, TestMove } from '@/core/botflow/live';
import { targetOver } from '@/core/botflow/live';
import { inOrder } from '@/core/bots/queue';
import { describeError } from '@/core/format/errors';
import type { WhatsAppIncoming, WhatsAppReply } from '@/core/whatsapp/events';
import { contactLocale } from '@/core/whatsapp/model';
import { channelById } from '@/services/bots/channels';
import { openConversation, setConversationStatus } from '@/services/bots/conversations';
import { activeRun, liveFlows, recentRuns, replaceRuns } from '@/services/bots/flows';
import type { BotRecord } from '@/services/bots/repo';
import { botRecord } from '@/services/bots/repo';
import type { LiveTest, TestSeat } from '@/services/bots/tests';
import { endTest, liveTest, setTarget, testConversationKey, testFlows, testKey, testSeat, testTargets } from '@/services/bots/tests';
import { whatsappLink } from '@/services/whatsapp/link';
import type { FlowStage } from './flows';
import { WINDOW_MS, haltTarget, resumeRun, startPart } from './flows';
import type { WhatsAppBotContext } from './handle';
import { testTurn } from './handle';

const AT_ONCE = 5;

interface Desk {
  ctx: WhatsAppBotContext;
  bot: BotRecord;
}

async function deskOf(test: Pick<LiveTest, 'channelId'>): Promise<Desk | null> {
  const row = await channelById(test.channelId);
  const link = row ? whatsappLink(row) : null;
  return row && link ? { ctx: { channelId: row.id, botId: row.botId, settings: link.settings, client: link.client, panel: true }, bot: botRecord(row.bot) } : null;
}

async function stageOf({ ctx, bot }: Desk, { test, target }: TestSeat): Promise<FlowStage> {
  const contactKey = testKey(target.id);
  const locale = contactLocale(bot.config.language, { from: target.phone, waId: target.phone, userId: target.userId });
  const conversation = await openConversation({
    botId: bot.id,
    channelId: ctx.channelId,
    provider: 'whatsapp',
    externalKey: testConversationKey(test.id, target.phone),
    title: target.name || `+${target.phone}`,
    contactName: target.name,
    contactKey,
    userId: null,
    projectId: null,
    testId: test.id,
  });
  if (target.conversationId !== conversation.id) await setTarget(target.id, { conversationId: conversation.id });
  if (conversation.status !== 'open') await setConversationStatus(conversation.id, 'open');
  return {
    channelId: ctx.channelId,
    settings: ctx.settings,
    client: ctx.client,
    bot,
    conversationId: conversation.id,
    contactKey,
    person: { to: target.phone, userId: target.userId, name: target.name, phone: `+${target.phone}`, locale },
    flows: testFlows(test, target.part, await liveFlows(bot.id)),
    test: { plan: test, target: target.id, part: target.part },
  };
}

async function inTurn(channelId: string, targetId: string, job: (seat: TestSeat) => Promise<void>): Promise<void> {
  await inOrder(`${channelId}:${testKey(targetId)}`, async () => {
    const seat = await testSeat(targetId);
    if (!seat?.test.active) return;
    try {
      await job(seat);
    } catch (error) {
      await setTarget(targetId, { state: 'failed', error: describeError(error) });
    }
  });
}

export async function launchTest(testId: string): Promise<void> {
  const test = await liveTest(testId);
  if (!test?.active) return;
  const waiting = (await testTargets(testId)).filter((target) => target.state === 'sending');
  const desk = await deskOf(test);
  if (!desk) {
    for (const target of waiting) await setTarget(target.id, { state: 'failed', error: 'channel' });
    return;
  }
  let next = 0;
  const work = async () => {
    while (next < waiting.length) {
      const target = waiting[next++];
      await inTurn(test.channelId, target.id, async (seat) => startPart(await stageOf(desk, seat), 0, { vars: { ...test.values } }));
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, waiting.length) }, work));
}

export async function moveTarget(targetId: string, move: TestMove): Promise<void> {
  const known = await testSeat(targetId);
  if (!known?.test.active) return;
  haltTarget(known.test.channelId, targetId);
  await inTurn(known.test.channelId, targetId, async (seat) => {
    const { test, target } = seat;
    if (move.type === 'stop') {
      if (target.conversationId) await replaceRuns(target.conversationId);
      if (!targetOver(target.state)) await setTarget(targetId, { state: 'stopped', error: null });
      return;
    }
    const desk = await deskOf(test);
    if (!desk) {
      await setTarget(targetId, { state: 'failed', error: 'channel' });
      return;
    }
    const [last] = move.keep && target.conversationId ? await recentRuns(target.conversationId, new Date(Date.now() - WINDOW_MS), 1) : [];
    if (target.conversationId) await replaceRuns(target.conversationId);
    await startPart(await stageOf(desk, seat), Math.min(move.part, test.parts.length - 1), { vars: { ...test.values, ...last?.run.state.vars } });
  });
}

export async function finishTest(botId: string, testId: string): Promise<boolean> {
  const test = await liveTest(testId);
  if (!test || test.botId !== botId) return false;
  for (const target of await testTargets(testId)) haltTarget(test.channelId, target.id);
  return endTest(botId, testId);
}

function messageOf(input: Exclude<PersonInput, { type: 'open' | 'event' | 'verify' | 'time' }>, { target }: TestSeat): WhatsAppIncoming {
  const reply = ((): WhatsAppReply | null => {
    switch (input.type) {
      case 'text':
        return null;
      case 'media':
        return { type: 'media', media: input.media, id: '', caption: input.caption, name: '', mediaType: '' };
      default:
        return input;
    }
  })();
  const text = input.type === 'text' ? input.text.trim() : input.type === 'choice' ? input.label : '';
  const type = { text: 'text', choice: 'interactive', form: 'interactive', location: 'location', contact: 'contacts', order: 'order', media: input.type === 'media' ? input.media : 'image' }[input.type];
  return { id: `panel-${randomUUID()}`, type, kind: text ? 'text' : 'media', text, from: target.phone, waId: target.phone, userId: target.userId, name: target.name, username: null, at: Date.now(), group: false, number: '', ...(reply ? { reply } : {}) };
}

export async function answerTarget(targetId: string, input: PersonInput): Promise<boolean> {
  const seat = await testSeat(targetId);
  if (!seat?.test.active) return false;
  if (input.type === 'open' || input.type === 'event' || input.type === 'verify' || input.type === 'time') {
    const run = seat.target.conversationId ? await activeRun(seat.target.conversationId) : null;
    return run ? (await resumeRun(run.id, input, null, input.type === 'time'))?.outcome != null : false;
  }
  const desk = await deskOf(seat.test);
  if (!desk) return false;
  await testTurn(desk.ctx, desk.bot, targetId, messageOf(input, seat));
  return true;
}
