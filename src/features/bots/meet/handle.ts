import type { BotChannel, BotMeeting } from '@prisma/client';
import { effectiveAccess, finalReply } from '@/core/bots/model';
import type { ReplyMode } from '@/core/bots/prompt';
import { describeError } from '@/core/format/errors';
import type { MeetEvent } from '@/core/meet/events';
import { meetChatParts, spokenText } from '@/core/meet/format';
import type { MeetSettings, MeetingStatus } from '@/core/meet/model';
import { WAKE_WINDOW_MS, addressed, nextMeetingStatus, recentTranscript, sameSpeaker, wakeWords } from '@/core/meet/model';
import type { MeetTextKey } from '@/core/meet/texts';
import { MEET_TEXT } from '@/core/meet/texts';
import { answerAsBot } from '@/services/bots/answer';
import { markChannelLive, setChannelState } from '@/services/bots/channels';
import { countUsage } from '@/services/bots/conversations';
import { buildMeetingReport } from '@/services/bots/meeting-report';
import { recordSourceUses } from '@/services/bots/source-log';
import { appendUtterance, bumpAnswers, claimReport, hasUtterance, meetingById, meetingForEvent, meetingUtterances, recentUtterances, replaceSpeech, updateMeetingState } from '@/services/bots/meetings';
import type { BotRecord } from '@/services/bots/repo';
import { botById, botGrants, botKnowledge } from '@/services/bots/repo';
import type { MeetClient } from '@/services/meet/api';
import { meetDetail } from '@/services/meet/api';
import { meetChannelOf, verifyingSecrets } from '@/services/meet/channel';
import { translateDynamic } from '@/shared/i18n/translate';

export interface MeetBotContext {
  channelId: string;
  botId: string;
  settings: MeetSettings;
  client: MeetClient;
  secrets: readonly string[];
}

const awaiting = new Map<string, { speaker: string; until: number }>();

const LIMIT_NOTICE = 'notice:limit';

export async function applyMeetingStatus(meeting: Pick<BotMeeting, 'id' | 'status' | 'startedAt'>, status: MeetingStatus, detail: string | null, at: number, by: string | null = null): Promise<MeetingStatus | null> {
  const next = nextMeetingStatus(meeting.status, status);
  if (!next) return null;
  const when = new Date(at);
  await updateMeetingState(meeting.id, {
    status: next,
    ...(next === 'in_call' && !meeting.startedAt ? { startedAt: when } : {}),
    ...(next === 'ended' || next === 'failed' ? { endedAt: when } : {}),
    ...(next === 'failed' ? { lastError: detail ?? 'failed' } : {}),
  });
  await appendUtterance(meeting.id, { kind: 'event', speaker: by ?? '', text: detail ?? '', externalId: `status:${next}`, meta: { event: next, detail, by }, at: when });
  if (next === 'ended' || next === 'failed') awaiting.delete(meeting.id);
  return next;
}

function spokenLength(rows: readonly { text: string }[]): number {
  return rows.reduce((sum, row) => sum + row.text.length, 0);
}

export async function finishMeeting(meetingId: string): Promise<void> {
  awaiting.delete(meetingId);
  const meeting = await meetingById(meetingId);
  if (!meeting || (meeting.status !== 'ended' && meeting.status !== 'failed')) return;
  if (!(await claimReport(meeting.id, 'first'))) return;
  const channel = meeting.channel ? meetChannelOf(meeting.channel) : null;
  if (channel && meeting.externalId) {
    const lines = await channel.client.transcript(meeting.externalId).catch(() => null);
    if (lines?.length) {
      const live = (await meetingUtterances(meeting.id)).filter((row) => row.kind === 'speech');
      if (spokenLength(lines) >= spokenLength(live) * 0.8) await replaceSpeech(meeting.id, lines, meeting.startedAt);
    }
  }
  await buildMeetingReport(meeting.id, { claimed: true });
}

function questionOf(meetingId: string, event: Extract<MeetEvent, { kind: 'speech' | 'chat' }>, words: string[][], now = Date.now()): string | null {
  const hit = event.kind === 'chat' && event.toBot ? 'question' : addressed(event.text, words, event.kind);
  if (hit === 'question') {
    awaiting.delete(meetingId);
    return event.text;
  }
  if (hit === 'wake') {
    awaiting.set(meetingId, { speaker: event.speaker, until: now + WAKE_WINDOW_MS });
    return null;
  }
  const pending = awaiting.get(meetingId);
  if (pending && event.kind === 'speech' && pending.speaker === event.speaker && pending.until >= now) {
    awaiting.delete(meetingId);
    return event.text;
  }
  return null;
}

async function deliver(ctx: MeetBotContext, meeting: BotMeeting, bot: BotRecord, text: string, reply: ReplyMode, meta: object, externalId: string | null = null): Promise<void> {
  if (!meeting.externalId) return;
  const failures: string[] = [];
  if (reply === 'voice') {
    try {
      await ctx.client.speak(meeting.externalId, spokenText(text));
    } catch (error) {
      failures.push(meetDetail(error));
    }
  }
  try {
    for (const part of meetChatParts(text)) await ctx.client.chat(meeting.externalId, part);
  } catch (error) {
    failures.push(meetDetail(error));
  }
  await appendUtterance(meeting.id, { kind: 'bot', speaker: bot.name, text, meta, externalId });
  if (failures.length) {
    await setChannelState(ctx.channelId, { status: 'error', lastError: failures[0] });
    await appendUtterance(meeting.id, { kind: 'event', speaker: bot.name, text: failures.join(' · '), meta: { event: 'undelivered' } });
  } else {
    await markChannelLive(ctx.channelId);
  }
}

async function answerInMeeting(ctx: MeetBotContext, bot: BotRecord, meeting: BotMeeting, event: Extract<MeetEvent, { kind: 'speech' | 'chat' }>, question: string): Promise<void> {
  const language = ctx.settings.language;
  const say = (key: MeetTextKey) => (language === 'tr' || language === 'en' ? translateDynamic(language, key) : MEET_TEXT[language][key]);
  const notice = async () => {
    if (!(await hasUtterance(meeting.id, LIMIT_NOTICE))) await deliver(ctx, meeting, bot, say('meet.reply.limit'), 'chat', { event: 'limit' }, LIMIT_NOTICE);
  };
  if (meeting.answers >= ctx.settings.answerLimit) return notice();
  const used = await countUsage(bot.id, `meet:${meeting.id}`);
  if (used.bot > bot.config.dailyMessages) return notice();
  const grants = await botGrants(bot.id);
  const access = effectiveAccess({ audience: bot.audience, actions: bot.config.actions, grants, member: null, membersOnly: false });
  const focus = access.find((item) => item.projectId === meeting.projectId) ?? null;
  const recent = await recentUtterances(meeting.id);
  const transcript = recentTranscript(
    recent.map((row) => ({ kind: row.kind, speaker: row.speaker, text: row.text, at: row.at.getTime() })),
    bot.name,
  );
  const knowledge = await botKnowledge(bot.id, true);
  const reply: ReplyMode = meeting.mode === 'voice' && event.kind === 'speech' ? 'voice' : 'chat';
  const asker = event.speaker || say('meet.someone');
  const result = await answerAsBot({ bot, knowledge, access, provider: 'meet', mode: reply, asker: { name: asker, userId: null }, focus, history: [], question, meeting: { title: meeting.title, transcript, language } }).catch((error: unknown) => ({
    text: '',
    actions: [],
    handedOff: null,
    error: describeError(error),
    meta: { model: null, inputTokens: 0, outputTokens: 0, tools: [], sources: [], ms: 0, error: describeError(error) },
  }));
  const answer = finalReply(bot.config, result);
  await deliver(ctx, meeting, bot, answer || say('meet.reply.failed'), reply, { ...result.meta, question, asker, reply });
  await recordSourceUses({ botId: bot.id, sources: result.meta.sources });
  await bumpAnswers(meeting.id);
}

async function contextFor(ctx: MeetBotContext, meeting: BotMeeting & { channel: BotChannel | null }): Promise<MeetBotContext | null> {
  if (meeting.channelId === ctx.channelId) return meeting.botId === ctx.botId ? ctx : null;
  if (!meeting.channel || !meeting.channel.enabled) return null;
  const other = meetChannelOf(meeting.channel);
  if (!other || !verifyingSecrets(other.secret).some((secret) => ctx.secrets.includes(secret))) return null;
  return { channelId: meeting.channel.id, botId: meeting.channel.botId, settings: other.settings, client: other.client, secrets: verifyingSecrets(other.secret) };
}

export async function handleMeetEvent(base: MeetBotContext, event: MeetEvent): Promise<void> {
  const meeting = await meetingForEvent(event.botId, event.meetingId);
  if (!meeting) return;
  const ctx = await contextFor(base, meeting);
  if (!ctx || meeting.botId !== ctx.botId) return;
  if (event.kind === 'status') {
    await applyMeetingStatus(meeting, event.status, event.detail, event.at);
    if (event.final) await finishMeeting(meeting.id);
    return;
  }
  const bot = await botById(ctx.botId);
  if (!bot || sameSpeaker(event.speaker, bot.name)) return;
  const stored = await appendUtterance(meeting.id, { kind: event.kind, speaker: event.speaker, text: event.text, externalId: event.id, meta: { offsetMs: event.offsetMs, ...(event.toBot ? { toBot: true } : {}) }, at: new Date(event.at) });
  if (stored !== 'new') return;
  if (meeting.status === 'scheduled' || meeting.status === 'joining' || meeting.status === 'waiting') await applyMeetingStatus(meeting, 'in_call', null, event.at);
  if (meeting.mode === 'notes' || !bot.enabled || meeting.status === 'ended' || meeting.status === 'failed') return;
  const question = questionOf(meeting.id, event, wakeWords(bot.name, ctx.settings.wakeWords));
  if (!question) return;
  await answerInMeeting(ctx, bot, meeting, event, question);
}
