import { randomInt } from 'node:crypto';
import type { EffectResult, FlowEffect, FlowEnv, FlowInput, FlowRun, Outcome, Play } from '@/core/botflow/engine';
import { START_KEY, begin, composeRequest, destinationOf, flowSaying, namesOption, newRun, nextWake, offerOut, readKey, receive, repeat, repeatedTap, startedBy } from '@/core/botflow/engine';
import type { OutMessage } from '@/core/botflow/message';
import { payloadOf, simplerOf, summaryOf, transcriptOf } from '@/core/botflow/message';
import type { TargetState } from '@/core/botflow/live';
import type { FlowView } from '@/core/botflow/model';
import { WA, optionsOf, stepById } from '@/core/botflow/model';
import { closedSaying } from '@/core/botflow/schedule';
import { formatFor } from '@/core/botflow/text';
import { describeError } from '@/core/format/errors';
import { inOrder } from '@/core/bots/queue';
import type { DeliveryState, WhatsAppDelivery, WhatsAppIncoming } from '@/core/whatsapp/events';
import { isDeliveryState } from '@/core/whatsapp/events';
import { toWhatsApp, whatsappParts } from '@/core/whatsapp/format';
import { RETRY_CODES, channelTrouble, contentRefused } from '@/core/whatsapp/hints';
import type { WhatsAppStored } from '@/core/whatsapp/model';
import { channelById, markChannelLive, setChannelState } from '@/services/bots/channels';
import { appendAnswer, appendMessage, countUsage, recordDelivery, setConversationStatus } from '@/services/bots/conversations';
import { flowAnswer, flowPick } from '@/services/bots/flow-claude';
import type { SharedSource } from '@/services/bots/shared-files';
import type { RequestOutcome } from '@/services/bots/flow-request';
import { requestEffect, runRequest } from '@/services/bots/flow-request';
import type { FlowLink } from '@/services/bots/flow-tokens';
import { flowLink, withoutTokens } from '@/services/bots/flow-tokens';
import type { FlowContact, RunStart, StoredRun } from '@/services/bots/flows';
import { activeRun, deliveryOf, flowSecrets, liveFlows, openRun, recentRuns, runAwaiting, runById, saveRun } from '@/services/bots/flows';
import type { BotRecord } from '@/services/bots/repo';
import { botRecord } from '@/services/bots/repo';
import type { LiveTest } from '@/services/bots/tests';
import { seatOfConversation, setTarget, testFlows, testKey } from '@/services/bots/tests';
import { prisma } from '@/services/db/client';
import { publicUrl } from '@/services/paths';
import type { SentMessage, WhatsAppClient, WhatsAppRecipient } from '@/services/whatsapp/api';
import { WhatsAppError } from '@/services/whatsapp/api';
import { whatsappLink } from '@/services/whatsapp/link';
import type { SentTemplate } from '@/services/whatsapp/templates';
import { sendTemplate } from '@/services/whatsapp/templates';
import { translateDynamic } from '@/shared/i18n/translate';
import { flowWords } from '../flow-words';
import { arrival, arrivalOf, arrived, pause } from './pace';

export const WINDOW_MS = 24 * 3_600_000;
const RESUME_MS = 24 * 3_600_000;
const RATE_PAUSE_MS = 4_000;
const PACE = { text: 1_200, rich: 4_000 } as const;

export interface StageTest {
  plan: LiveTest;
  target: string;
  part: number;
}

export interface FlowStage {
  channelId: string;
  settings: WhatsAppStored;
  client: WhatsAppClient;
  bot: BotRecord;
  conversationId: string;
  contactKey: string;
  person: FlowContact;
  flows: Map<string, FlowView>;
  test?: StageTest | null;
}

interface Place {
  flow: string;
  step: string;
}

interface LastSent {
  id: string;
  ms: number;
  out: OutMessage;
  place: Place;
  step: string;
  hide: readonly string[];
}

interface Live {
  flow: string;
  run: FlowRun;
  delivery: { id: string; state: DeliveryState | null; at: number | null };
  last: LastSent | null;
}

export type FlowTurn = { state: 'handled' } | { state: 'none' } | { state: 'aside'; flow: string; again: () => Promise<void> };

export function sendFailure(error: unknown): string {
  return error instanceof WhatsAppError ? error.detail : describeError(error);
}

export function linkBase(settings: Pick<WhatsAppStored, 'webhookBase'>): string {
  return settings.webhookBase || publicUrl('') || '';
}

function envOf(stage: Pick<FlowStage, 'settings' | 'bot' | 'person' | 'flows'>, live: Live): FlowEnv {
  const { person } = stage;
  const base = linkBase(stage.settings);
  return {
    flows: stage.flows,
    contact: { name: person.name, phone: person.phone },
    bot: stage.bot.name,
    words: flowWords(person.locale),
    format: formatFor(person.locale, stage.bot.config.timeZone),
    now: () => Date.now(),
    random: () => randomInt(2 ** 40) / 2 ** 40,
    link: (kind, step, part = '') => flowLink(base, { kind, run: live.run.id, flow: live.run.state.flow, step, part }),
    delivery: () => (live.run.state.sent && live.delivery.id === live.run.state.sent.id ? { state: live.delivery.state, at: live.delivery.at } : { state: null, at: null }),
  };
}

function hiddenIn(text: string, hide: readonly string[]): string {
  return withoutTokens(hide.reduce((out, value) => out.split(value).join('••••'), text));
}

const failedSend = (error: WhatsAppError) => ({ code: error.reason, status: error.status });

export function brokenChannel(error: unknown): boolean {
  return !(error instanceof WhatsAppError) || channelTrouble(failedSend(error));
}

export function lastingTrouble(error: unknown): boolean {
  return brokenChannel(error) && !(error instanceof WhatsAppError && RETRY_CODES.has(error.reason));
}

async function patiently<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof WhatsAppError) || !RETRY_CODES.has(error.reason)) throw error;
    await pause(RATE_PAUSE_MS);
    return work();
  }
}

export async function pushText(client: WhatsAppClient, recipient: WhatsAppRecipient, text: string): Promise<string | null> {
  let first: string | null = null;
  for (const part of whatsappParts(text)) {
    const id = await patiently(() => client.sendText({ ...recipient, text: part }));
    first ??= id || null;
  }
  return first;
}

export type Pushed = SentMessage & { out: OutMessage; changes: SentTemplate['changes'] };

export async function pushOut(client: WhatsAppClient, recipient: WhatsAppRecipient, out: OutMessage): Promise<Pushed> {
  const send = (message: OutMessage): Promise<SentMessage> => patiently(() => client.send(recipient, payloadOf(message)));
  if (out.type === 'template') return sendTemplate({ out, access: client.templates ?? null, send });
  return { ...(await send(out)), out, changes: [] };
}

type Sent = { id: string; sent: OutMessage; held: boolean; changes: Pushed['changes']; error: null } | { id: null; sent: null; error: string };

async function sendOut(stage: FlowStage, out: OutMessage): Promise<Sent> {
  const recipient = { to: stage.person.to, userId: stage.person.userId };
  let current: OutMessage | null = out;
  let failure = '';
  while (current) {
    try {
      const { id, held, out: sent, changes } = await pushOut(stage.client, recipient, current);
      await markChannelLive(stage.channelId);
      return { id, sent, held, changes, error: null };
    } catch (error) {
      failure ||= sendFailure(error);
      if (brokenChannel(error)) await setChannelState(stage.channelId, { status: 'error', lastError: sendFailure(error) });
      current = error instanceof WhatsAppError && contentRefused(failedSend(error)) ? simplerOf(current) : null;
    }
  }
  return { id: null, sent: null, error: failure };
}

async function note(stage: FlowStage, event: string, text: string, extra: Record<string, unknown> = {}): Promise<void> {
  await appendMessage(stage.conversationId, { role: 'note', author: stage.bot.name, text, meta: { event, ...extra } });
}

function placeOf(stage: FlowStage, run: FlowRun, step: string): Place {
  const flow = stage.flows.get(run.state.flow);
  return { flow: flow?.name ?? '', step: (flow && stepById(flow.definition, step)?.name) || step };
}

function seenBy(stage: Pick<FlowStage, 'test'>, live: Live, out: OutMessage, hide: readonly string[], step: string): object {
  if (!stage.test) return {};
  return { at: { flow: live.run.state.flow, step }, full: JSON.parse(hiddenIn(JSON.stringify(out), hide)) as object };
}

export async function deliveryTurn(channelId: string, update: WhatsAppDelivery): Promise<void> {
  await inOrder(`${channelId}:delivery:${update.id}`, async () => {
    const recorded = await recordDelivery(channelId, update);
    if (update.state === 'sent') return;
    arrived(update);
    const failed = update.state === 'failed';
    const run = recorded ? await runAwaiting(channelId, update.id, failed) : null;
    if (run) await resumeRun(run, failed ? { type: 'failed', error: update.error ?? 'failed' } : { type: 'status' }, update.id);
  });
}

export function sentMarks({ held, changes }: Pick<Pushed, 'held' | 'changes'>): object {
  return { ...(changes.length ? { fitted: changes } : {}), ...(held ? { held: true } : {}) };
}

async function transmit(stage: FlowStage, live: Live, out: OutMessage, place: Place, step: string, hide: readonly string[]): Promise<EffectResult> {
  const result = await sendOut(stage, out);
  if (result.error !== null) {
    await note(stage, 'undelivered', result.error, { place });
    return { ok: false, error: result.error };
  }
  live.last = { id: result.id, ms: result.sent.type === 'text' || result.sent.type === 'buttons' ? PACE.text : PACE.rich, out: result.sent, place, step, hide };
  await appendMessage(stage.conversationId, {
    role: 'bot',
    author: stage.bot.name,
    text: hiddenIn(transcriptOf(result.sent), hide),
    externalId: result.id || null,
    meta: { place, out: JSON.parse(hiddenIn(JSON.stringify(summaryOf(result.sent)), hide)) as object, ...sentMarks(result), ...seenBy(stage, live, result.sent, hide, step) },
  });
  const early = arrivalOf(result.id);
  if (early) void deliveryTurn(stage.channelId, early).catch((error: unknown) => console.error(`[wizmoni] whatsapp delivery ${stage.bot.name}: ${describeError(error)}`));
  return { ok: true, id: result.id, plain: out.type !== 'template' && result.sent !== out };
}

async function settled(stage: FlowStage, live: Live): Promise<void> {
  const { last } = live;
  if (!last) return;
  await arrival(last.id, last.ms);
  if (arrivalOf(last.id)?.state !== 'failed') return;
  live.last = null;
  const plain = simplerOf(last.out);
  if (plain) await transmit(stage, live, plain, last.place, last.step, last.hide);
}

async function performSend(stage: FlowStage, live: Live, effect: Extract<FlowEffect, { type: 'send' }>): Promise<EffectResult> {
  if (effect.out.type !== 'template' && Date.now() - live.run.state.inAt > WINDOW_MS) return { ok: false, error: 'window' };
  await settled(stage, live);
  return transmit(stage, live, effect.out, placeOf(stage, live.run, effect.step), effect.step, effect.hide ?? []);
}

async function withinLimits(stage: FlowStage): Promise<boolean> {
  const used = await countUsage(stage.bot.id, `whatsapp:${stage.contactKey}`);
  return used.bot <= stage.bot.config.dailyMessages && used.contact <= stage.bot.config.contactDailyMessages;
}

export function fileSource({ channelId, client }: Pick<FlowStage, 'channelId' | 'client'>): SharedSource {
  return { place: channelId, read: (file, limit) => client.media({ id: file.id, number: file.number ?? '', limit }) };
}

async function performClaude(stage: FlowStage, live: Live, effect: Extract<FlowEffect, { type: 'claude' }>): Promise<EffectResult> {
  const place = placeOf(stage, live.run, effect.step);
  if (!(await withinLimits(stage))) {
    await note(stage, 'flowError', 'limit', { place });
    return { ok: false, error: 'limit' };
  }
  if (effect.use === 'pick') {
    const picked = await flowPick({ bot: stage.bot, conversationId: stage.conversationId, instruction: effect.instruction, question: effect.question, options: effect.options, source: fileSource(stage) }).catch((error: unknown) => ({ ok: false as const, error: describeError(error) }));
    if (picked.ok) return { ok: true, text: picked.choice };
    await note(stage, 'flowError', picked.error, { place });
    return picked;
  }
  const result = await flowAnswer({ bot: stage.bot, conversationId: stage.conversationId, person: stage.person.name, instruction: effect.instruction, question: effect.question, write: effect.use === 'write', source: fileSource(stage) });
  if (result.error || !result.text) {
    await note(stage, 'flowError', result.error ?? 'empty', { place });
    return { ok: false, error: result.error ?? 'empty' };
  }
  const text = toWhatsApp(result.text, null);
  if (effect.use === 'write') return { ok: true, text };
  await settled(stage, live);
  let first: string | null = null;
  for (const part of whatsappParts(text)) {
    const out: OutMessage = { type: 'text', text: part };
    const sent = await sendOut(stage, out);
    if (sent.error !== null) {
      await note(stage, 'undelivered', sent.error, { place });
      return { ok: false, error: sent.error };
    }
    first ??= sent.id || null;
    live.last = { id: sent.id, ms: PACE.text, out, place, step: effect.step, hide: [] };
  }
  await appendAnswer(stage.bot.id, stage.conversationId, { author: stage.bot.name, text: result.text, externalId: first, meta: { ...result.meta, place } });
  return { ok: true, text };
}

class Halted extends Error {}

const board = globalThis as unknown as { __wizmoniHalts?: Set<string> };
const halts = (board.__wizmoniHalts ??= new Set<string>());

export function haltTarget(channelId: string, targetId: string): void {
  halts.add(targetId);
  void inOrder(`${channelId}:${testKey(targetId)}`, async () => {
    halts.delete(targetId);
  });
}

async function perform(stage: FlowStage, live: Live, effect: FlowEffect): Promise<EffectResult> {
  if (stage.test && halts.has(stage.test.target)) throw new Halted();
  switch (effect.type) {
    case 'send':
      return performSend(stage, live, effect);
    case 'request': {
      const result = await requestEffect(effect.request, await flowSecrets(stage.bot.id));
      if (!result.ok) await note(stage, 'flowError', result.error, { place: placeOf(stage, live.run, effect.step) });
      return result;
    }
    case 'claude':
      return performClaude(stage, live, effect);
    case 'sleep':
      await pause(effect.ms);
      return { ok: true };
    case 'notify':
      await note(stage, 'flowNote', effect.text, { place: placeOf(stage, live.run, effect.step) });
      return { ok: true };
    default:
      await setConversationStatus(stage.conversationId, 'handoff');
      await note(stage, 'handoff', effect.reason);
      return { ok: true };
  }
}

async function drive<T>(stage: FlowStage, live: Live, play: Play<T>): Promise<T | null> {
  const seen = { ...live.run.state.seen };
  let value: T | null = null;
  let broke: unknown = null;
  try {
    let turn = play.next();
    while (!turn.done) turn = play.next(await perform(stage, live, turn.value));
    value = turn.value;
  } catch (error) {
    const halted = error instanceof Halted;
    if (!halted) broke = error;
    live.run.status = halted ? 'stopped' : 'failed';
    live.run.error = halted ? null : describeError(error);
    live.run.state.waiting = null;
  }
  const { run } = live;
  if (run.status === 'failed' && run.error === 'window') run.status = 'expired';
  if (run.status === 'failed') await note(stage, 'flowError', run.error ?? 'failed', { place: placeOf(stage, run, run.state.step), stopped: true });
  await saveRun(run, stage.flows, seen, nextWake(run, stage.flows.get(run.state.flow)?.definition), Date.now(), !stage.test);
  if (stage.test) await follow(stage, stage.test, live);
  if (broke) throw broke;
  return value;
}

const TARGET_OF: Record<FlowRun['status'], TargetState> = { active: 'running', done: 'done', stopped: 'stopped', expired: 'expired', handoff: 'handoff', failed: 'failed', replaced: 'stopped' };

async function follow(stage: FlowStage, test: StageTest, live: Live): Promise<void> {
  const { run } = live;
  const next = test.part + 1;
  if (run.status === 'done' && live.flow === test.plan.parts[test.part]?.flow && next < test.plan.parts.length) {
    await startPart(stage, next, { vars: run.state.vars, last: live.last });
    return;
  }
  await setTarget(test.target, { state: TARGET_OF[run.status], error: run.status === 'failed' ? (run.error ?? 'failed') : null });
}

export async function startPart(stage: FlowStage, part: number, carry: Carry): Promise<void> {
  const { test } = stage;
  if (!test) return;
  stage.flows = testFlows(test.plan, part, await liveFlows(stage.bot.id));
  test.part = part;
  const flow = stage.flows.get(test.plan.parts[part]?.flow ?? '');
  if (!flow) {
    await setTarget(test.target, { state: 'failed', part, error: 'flow' });
    return;
  }
  await setTarget(test.target, { state: 'running', part, error: null });
  if (test.plan.parts.length > 1) await note(stage, 'testPart', `${part + 1}/${test.plan.parts.length}: ${flow.name}`);
  await beginFlow(stage, flow, 'test', '', null, carry);
}

const fresh = (run: FlowRun, last: LastSent | null = null): Live => ({ flow: run.state.flow, run, delivery: { id: '', state: null, at: null }, last });

async function liveOf(stage: FlowStage, stored: StoredRun): Promise<Live> {
  const id = stored.run.state.sent?.id ?? '';
  const found = id ? await deliveryOf(stage.conversationId, id) : { state: null, at: null };
  return { flow: stored.flowId, run: stored.run, delivery: { id, state: isDeliveryState(found.state) ? found.state : null, at: found.at }, last: null };
}

export interface Carry {
  vars?: Record<string, string>;
  last?: LastSent | null;
}

const testRef = (stage: Pick<FlowStage, 'test'>) => (stage.test ? { id: stage.test.plan.id, part: stage.test.part } : null);

export async function beginFlow(stage: FlowStage, flow: FlowView, startedBy: RunStart, key = '', tapped: FlowInput | null = null, carry: Carry = {}): Promise<void> {
  const at = Date.now();
  const id = await openRun({ botId: stage.bot.id, flowId: flow.id, conversationId: stage.conversationId, channelId: stage.channelId, contact: stage.person, startedBy, at, test: testRef(stage) });
  const live = fresh(newRun(id, flow.id, { now: () => at, random: () => randomInt(2 ** 40) / 2 ** 40 }, carry.vars), carry.last);
  const env = envOf(stage, live);
  if (tapped) await drive(stage, live, receive(live.run, tapped, env));
  else await drive(stage, live, begin(live.run, key, env));
}

async function carryOn(stage: FlowStage, old: StoredRun, startedBy: RunStart, input: FlowInput): Promise<void> {
  const at = Date.now();
  const id = await openRun({ botId: stage.bot.id, flowId: old.flowId, conversationId: stage.conversationId, channelId: stage.channelId, contact: stage.person, startedBy, at, test: testRef(stage) });
  const live = await liveOf(stage, old);
  live.run = { id, status: 'active', error: null, state: { ...old.run.state, waiting: null, check: null, seen: {}, tries: 0, taps: [], inAt: at, startedAt: at } };
  await drive(stage, live, receive(live.run, input, envOf(stage, live)));
}

function inputOf(message: WhatsAppIncoming, at: number): FlowInput | null {
  const { reply } = message;
  if (reply) return reply.type === 'choice' || reply.type === 'form' ? { ...reply, at } : reply;
  return message.kind === 'text' ? { type: 'text', text: message.text } : null;
}

function knownTap(stage: FlowStage, id: string): boolean {
  const key = readKey(id);
  const flow = key ? stage.flows.get(key.flow) : undefined;
  const step = key && flow ? stepById(flow.definition, key.step) : null;
  if (!key || !step) return false;
  return step.kind === 'form' || optionsOf(step).some((option) => option.id === key.option);
}

async function closedTurn(stage: FlowStage, flow: FlowView): Promise<FlowTurn> {
  const { person, bot } = stage;
  const known: Record<string, string> = { name: person.name, first_name: person.name.trim().split(/\s+/)[0] ?? '', phone: person.phone, bot: bot.name };
  const text = flow.closed ? closedSaying(flow.closed, (name) => known[name], formatFor(person.locale, bot.config.timeZone)) : '';
  if (!text) return { state: 'none' };
  const result = await sendOut(stage, { type: 'text', text });
  if (result.error === null) await appendMessage(stage.conversationId, { role: 'bot', author: bot.name, text, externalId: result.id || null, meta: { event: 'closed', place: { flow: flow.name, step: '' } } });
  else await note(stage, 'undelivered', result.error, { place: { flow: flow.name, step: '' } });
  return { state: 'handled' };
}

async function halted(stage: FlowStage, stored: StoredRun, flow: FlowView): Promise<FlowTurn> {
  const { run } = stored;
  run.status = 'stopped';
  run.state.waiting = null;
  await saveRun(run, stage.flows, run.state.seen, null, Date.now(), !stage.test);
  return closedTurn(stage, flow);
}

export async function flowTurn(stage: FlowStage, message: WhatsAppIncoming, at = Date.now()): Promise<FlowTurn> {
  const input = inputOf(message, at);
  if (!input) return { state: 'none' };
  const [stored, [last]] = await Promise.all([activeRun(stage.conversationId), recentRuns(stage.conversationId, new Date(Date.now() - RESUME_MS), 1)]);
  const answered = last && last.run.status !== 'failed' ? last.run : null;
  if (input.type === 'choice' && answered && repeatedTap(answered, input.id, at)) return { state: 'handled' };
  const inside = stored ? stage.flows.get(stored.run.state.flow) : undefined;
  if (stored && inside?.closed?.stop) {
    const told = await halted(stage, stored, inside);
    if (told.state === 'handled') return told;
  }
  const active = stored && inside && !inside.closed?.stop ? stored : null;
  const live = active ? await liveOf(stage, active) : null;
  if (input.type === 'choice') {
    const key = readKey(input.id);
    const flow = key?.step === START_KEY ? stage.flows.get(key.flow) : undefined;
    if (flow?.closed) return closedTurn(stage, flow);
    if (flow) {
      await beginFlow(stage, flow, 'button', input.id);
      return { state: 'handled' };
    }
  }
  if (input.type === 'text' && !(live && namesOption(live.run, input.text, envOf(stage, live)))) {
    const flow = startedBy(input.text, stage.flows.values(), Boolean(live));
    const told = flow?.closed ? await closedTurn(stage, flow) : null;
    if (told?.state === 'handled') return told;
    if (flow && !told) {
      const word = `word:${flow.id}`;
      if (!answered || !repeatedTap(answered, word, at, 1)) await beginFlow(stage, flow, 'word', word);
      return { state: 'handled' };
    }
  }
  if (live) {
    const name = stage.flows.get(live.run.state.flow)?.name ?? '';
    const outcome = await drive(stage, live, receive(live.run, input, envOf(stage, live)));
    if (outcome === 'left') return { state: 'none' };
    if (outcome !== 'unknown') return { state: 'handled' };
    return {
      state: 'aside',
      flow: name,
      again: async () => {
        await drive(stage, live, repeat(live.run, envOf(stage, live)));
      },
    };
  }
  const before = last ? stage.flows.get(last.run.state.flow) : undefined;
  const settings = before?.definition.settings;
  if (last && input.type === 'text' && settings && flowSaying(last.run, input.text, 'menuWords', stage)) {
    if (before?.closed) return closedTurn(stage, before);
    await carryOn(stage, last, 'menu', input);
    return { state: 'handled' };
  }
  if (input.type === 'choice' && knownTap(stage, input.id)) {
    const flow = stage.flows.get(readKey(input.id)?.flow ?? '');
    if (flow?.closed) return closedTurn(stage, flow);
    if (last && settings) await carryOn(stage, last, 'button', input);
    else if (flow) await beginFlow(stage, flow, 'button', '', input);
    return { state: 'handled' };
  }
  if (input.type === 'form' && last && settings && readKey(input.token)) {
    if (before?.closed) return closedTurn(stage, before);
    await carryOn(stage, last, 'form', input);
    return { state: 'handled' };
  }
  return { state: 'none' };
}

export function personOf(message: WhatsAppIncoming, locale: 'en' | 'tr'): FlowContact {
  const digits = (message.from ?? message.waId ?? '').replace(/\D/g, '');
  return { to: message.from, userId: message.userId, name: message.name || (message.username ? `@${message.username}` : ''), phone: digits ? `+${digits}` : '', locale };
}

export function offered(flows: ReadonlyMap<string, FlowView>): FlowView[] {
  return [...flows.values()].filter((flow) => flow.definition.settings.offer && !flow.closed);
}

export async function sendWithOffers(stage: FlowStage, text: string, flows: readonly FlowView[], intro: string): Promise<{ id: string | null; out: OutMessage | null; error: string | null }> {
  const { locale } = stage.person;
  const choose = translateDynamic(locale, 'botflow.word.choose');
  const parts = text ? whatsappParts(text) : [];
  const joined = [text, intro].filter(Boolean).join('\n\n');
  const together = offerOut(flows, joined, choose);
  if (together && joined && parts.length <= 1 && joined.length <= (together.type === 'buttons' ? WA.body : WA.text)) {
    const result = await sendOut(stage, together);
    if (result.error === null) return { id: result.id || null, out: result.sent, error: null };
  }
  let first: string | null = null;
  for (const part of parts) {
    const result = await sendOut(stage, { type: 'text', text: part });
    if (result.error !== null) return { id: first, out: null, error: result.error };
    first ??= result.id || null;
  }
  const alone = offerOut(flows, intro || translateDynamic(locale, 'botflow.reply.offer'), choose);
  if (!alone) return { id: first, out: null, error: null };
  const result = await sendOut(stage, alone);
  if (result.error !== null) return { id: first, out: null, error: parts.length ? null : result.error };
  return { id: first ?? (result.id || null), out: alone, error: null };
}

export async function sceneOf(stored: Pick<StoredRun, 'botId' | 'testId' | 'testPart' | 'conversationId'>): Promise<{ flows: Map<string, FlowView>; test: StageTest | null }> {
  const live = await liveFlows(stored.botId);
  const seat = stored.testId ? await seatOfConversation(stored.conversationId) : null;
  if (!seat) return { flows: live, test: null };
  return { flows: testFlows(seat.test, stored.testPart, live), test: { plan: seat.test, target: seat.target.id, part: stored.testPart } };
}

export interface Resumed {
  outcome: Outcome | null;
  status: string;
}

export async function resumeRun(runId: string, input: FlowInput, messageId: string | null = null, hurry = false): Promise<Resumed | null> {
  const known = await runById(runId);
  if (!known) return null;
  const conversation = await prisma.botConversation.findUnique({ where: { id: known.conversationId }, select: { contactKey: true } });
  if (!conversation) return null;
  let resumed: Resumed | null = null;
  await inOrder(`${known.channelId}:${conversation.contactKey}`, async () => {
    const stored = await runById(runId);
    const over = stored?.run.status === 'done' && input.type === 'failed' && !(await activeRun(known.conversationId));
    if (!stored || (stored.run.status !== 'active' && !over) || (messageId !== null && stored.run.state.sent?.id !== messageId)) {
      resumed = { outcome: null, status: stored?.run.status ?? 'failed' };
      return;
    }
    const [row, current] = await Promise.all([channelById(known.channelId), prisma.botConversation.findUnique({ where: { id: known.conversationId }, select: { status: true } })]);
    if (!current || (over && current.status !== 'open')) {
      resumed = { outcome: null, status: stored.run.status };
      return;
    }
    const { flows, test } = await sceneOf(stored);
    const open = stored.testId ? Boolean(test?.plan.active) : Boolean(row?.enabled && row.bot.enabled);
    const link = row && open ? whatsappLink(row) : null;
    const inside = flows.get(stored.run.state.flow);
    if (!row || !link || current.status !== 'open' || !inside || inside.closed?.stop) {
      const { run } = stored;
      if (input.type === 'time' || current.status !== 'open') {
        run.status = current.status === 'handoff' ? 'handoff' : 'stopped';
        run.state.waiting = null;
        await saveRun(run, flows, run.state.seen, null, Date.now(), !stored.testId);
        if (test) await setTarget(test.target, { state: TARGET_OF[run.status] });
      }
      resumed = { outcome: null, status: run.status };
      return;
    }
    if (hurry && stored.run.state.waiting?.until) stored.run.state.waiting.until = Date.now();
    const stage: FlowStage = { channelId: row.id, settings: link.settings, client: link.client, bot: botRecord(row.bot), conversationId: stored.conversationId, contactKey: conversation.contactKey, person: stored.contact, flows, test };
    const live = await liveOf(stage, stored);
    const env = envOf(stage, live);
    const outcome = await drive(stage, live, receive(live.run, input, env));
    if (input.type === 'time' && outcome === 'ignored' && live.run.status === 'active') {
      const wake = nextWake(live.run, flows.get(live.run.state.flow)?.definition);
      if (wake !== null && wake <= Date.now()) {
        live.run.status = 'expired';
        live.run.state.waiting = null;
        await saveRun(live.run, flows, live.run.state.seen, null, Date.now(), !stored.testId);
        if (test) await setTarget(test.target, { state: 'expired', error: null });
      }
    }
    resumed = { outcome, status: live.run.status };
  });
  return resumed;
}

export async function linkTarget(link: FlowLink): Promise<string | null> {
  const stored = await runById(link.run);
  const row = stored ? await channelById(stored.channelId) : null;
  const whatsapp = row ? whatsappLink(row) : null;
  if (!stored || !row || !whatsapp) return null;
  const { flows } = await sceneOf(stored);
  const flow = flows.get(link.flow);
  const step = flow ? stepById(flow.definition, link.step) : null;
  if (!step) return null;
  const stage: FlowStage = { channelId: row.id, settings: whatsapp.settings, client: whatsapp.client, bot: botRecord(row.bot), conversationId: stored.conversationId, contactKey: '', person: stored.contact, flows };
  const url = destinationOf(stored.run, step, link.part, envOf(stage, await liveOf(stage, stored)));
  return /^https?:\/\//i.test(url) ? url : null;
}

export async function requestPreview(input: Pick<FlowStage, 'bot' | 'settings' | 'person'> & { flow: FlowView; stepId: string; vars: Record<string, string> }): Promise<RequestOutcome | null> {
  const step = stepById(input.flow.definition, input.stepId);
  if (step?.kind !== 'request') return null;
  const live = fresh(newRun('test', input.flow.id, { now: () => Date.now(), random: Math.random }, input.vars));
  live.run.state.step = step.id;
  const env = envOf({ settings: input.settings, bot: input.bot, person: input.person, flows: new Map([[input.flow.id, input.flow]]) }, live);
  return runRequest(composeRequest(step, live.run, env), await flowSecrets(input.bot.id));
}
