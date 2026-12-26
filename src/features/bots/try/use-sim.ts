'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FlowInput } from '@/core/botflow/engine';
import { destinationOf, readKey, startedBy } from '@/core/botflow/engine';
import type { FlowView } from '@/core/botflow/model';
import { formOf, linkedFlows, secretVariables, stepById } from '@/core/botflow/model';
import type { FlowPart } from '@/core/botflow/part';
import { partInputs, partOf } from '@/core/botflow/part';
import type { SimAnswers, SimEntry, SimNote, SimSetup, SimState } from '@/core/botflow/sim';
import { readSimLink, savedSamples, simBegin, simContinues, simEnv, simNote, simReceive, simSkip, simStep, simValues } from '@/core/botflow/sim';
import { formatFor } from '@/core/botflow/text';
import type { Locale } from '@/shared/i18n/config';
import { useTranslator } from '@/shared/i18n/provider';
import type { IconName } from '@/shared/ui/icons';
import { tryFlowClaudeAction, tryFlowRequestAction } from '../flow-actions';
import { flowWords } from '../flow-words';
import { errorText, failureText, stepName } from '../flows/bits';
import type { BubbleActions } from '../flows/bubble';
import { testFlowsAction } from '../test-actions';
import type { PhoneSession, QuickAct } from './phone';

export const SAMPLE_CONTACT = { name: 'Deniz Kaya', phone: '+905550000000' };

const NOTE_ICON: Record<SimNote, IconName> = {
  asleep: 'clock',
  request: 'api',
  requestSample: 'api',
  requestFailed: 'alert',
  claudeSample: 'assistant',
  claudeEmpty: 'assistant',
  claudeFailed: 'alert',
  notify: 'bookmark',
  handoff: 'users',
  opened: 'external',
  event: 'signal',
  part: 'layers',
  skipped: 'clock',
  aside: 'assistant',
  left: 'logout',
  done: 'check',
  stopped: 'stop',
  failed: 'alert',
  wrong: 'alert',
  late: 'clock',
  ignored: 'info',
};

const TIMED = new Set(['time', 'open', 'event', 'verify', 'choice', 'answer', 'field', 'form']);

const BAD = new Set<SimNote>(['requestFailed', 'claudeFailed', 'failed', 'wrong', 'late']);

export interface TryBot {
  name: string;
  timeZone: string;
  outside: 'claude' | 'flows';
}

export function useKnownFlows(botId: string, own: FlowView | null, linked: readonly FlowView[], parts: readonly FlowPart[]): ReadonlyMap<string, FlowView> {
  const [loaded, setLoaded] = useState<readonly FlowView[]>([]);
  const known = useMemo(() => new Map([...loaded, ...linked, ...(own ? [own] : [])].map((item) => [item.id, item])), [linked, loaded, own]);
  const wanted = [...parts.map((part) => part.flow), ...[...known.values()].flatMap((flow) => linkedFlows(flow.definition))];
  const missing = [...new Set(wanted)].filter((id) => id && !known.has(id)).sort().join(',');
  useEffect(() => {
    if (!missing) return;
    let live = true;
    testFlowsAction(botId).then(
      (all) => live && setLoaded(all),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [botId, missing]);
  return known;
}

interface Playing {
  sim: SimState;
  part: number;
  began: string;
}

export interface SimSession extends PhoneSession {
  part: number;
  started: boolean;
  place: { flow: string; step: string } | null;
  start: (part?: number, keep?: boolean) => void;
  clock: (at: number) => string;
}

export interface SimInput {
  botId: string;
  flows: ReadonlyMap<string, FlowView>;
  parts: readonly FlowPart[];
  values: Readonly<Record<string, string>>;
  bot: TryBot;
  locale: Locale;
  realRequest: boolean;
  realClaude: boolean;
}

export function useSim({ botId, flows, parts, values, bot, locale, realRequest, realClaude }: SimInput): SimSession {
  const t = useTranslator();
  const [playing, setPlaying] = useState<Playing | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<PhoneSession['form']>(null);

  const setupFor = useCallback(
    (index: number): SimSetup => {
      const part = parts[index];
      const flow = part ? flows.get(part.flow) : undefined;
      const cut = flow && part ? new Map([...flows, [flow.id, { ...flow, definition: partOf(flow.definition, part) }]]) : flows;
      return { flows: cut, bot: bot.name, contact: SAMPLE_CONTACT, words: flowWords(locale), format: formatFor(locale, bot.timeZone), now: () => Date.now(), random: () => Math.random() };
    },
    [bot.name, bot.timeZone, flows, locale, parts],
  );
  const setup = useMemo(() => setupFor(playing?.part ?? 0), [playing?.part, setupFor]);

  const latest = useRef({ playing, busy, setupFor, parts, flows, values });
  useEffect(() => {
    latest.current = { playing, busy, setupFor, parts, flows, values };
  }, [playing, busy, setupFor, parts, flows, values]);

  const answers = useMemo<SimAnswers>(
    () => ({
      ...(realRequest
        ? {
            request: async (effect, flowId) => {
              const { flows: known, playing: now } = latest.current;
              const definition = known.get(flowId)?.definition;
              if (!definition) return { ok: false, error: 'flow' };
              const result = await tryFlowRequestAction(botId, flowId, { definition, step: effect.step, vars: now?.sim.run.state.vars ?? {} });
              if (!('ms' in result)) return { ok: false, error: errorText(t, result.error) };
              return result.ok ? { ok: true, data: result.data } : { ok: false, error: result.error ?? 'request' };
            },
          }
        : {}),
      ...(realClaude
        ? {
            claude: async (effect) => {
              const result = await tryFlowClaudeAction(botId, { use: effect.use, instruction: effect.instruction, question: effect.question, options: effect.options });
              return 'error' in result ? { ok: false, error: errorText(t, result.error) } : { ok: true, text: result.text };
            },
          }
        : {}),
    }),
    [botId, realClaude, realRequest, t],
  );

  const enter = useCallback(
    async (index: number, before: Playing | null, carried: Readonly<Record<string, string>> | null): Promise<Playing | null> => {
      const { parts: list, flows: known, values: given, setupFor: setupOf } = latest.current;
      const part = list[index];
      const flow = part ? known.get(part.flow) : undefined;
      if (!part || !flow) return before;
      const samples = Object.fromEntries(partInputs(known, list).map((item) => [item.name, item.sample]));
      const vars = { ...(part.from ? savedSamples(flow) : {}), ...samples, ...given, ...carried };
      const said = index === 0 && !part.from && !before ? (flow.definition.settings.words[0] ?? '') : '';
      const sim = await simBegin(setupOf(index), before?.sim ?? null, { flow: flow.id, said, part: list.length > 1 ? `${index + 1}/${list.length}: ${flow.name}` : '', vars }, answers);
      return { sim, part: index, began: flow.id };
    },
    [answers],
  );

  const work = useCallback(
    async (job: (setup: SimSetup, now: Playing | null) => Promise<Playing | null>) => {
      if (latest.current.busy) return;
      latest.current.busy = true;
      setBusy(true);
      try {
        const now = latest.current.playing;
        let next = await job(latest.current.setupFor(now?.part ?? 0), now);
        while (next && next.sim.run.status === 'done' && next.began === latest.current.parts[next.part]?.flow && next.part + 1 < latest.current.parts.length) {
          next = await enter(next.part + 1, next, next.sim.run.state.vars);
        }
        if (next) setPlaying(next);
      } finally {
        latest.current.busy = false;
        setBusy(false);
      }
    },
    [enter],
  );

  const start = useCallback(
    (part = 0, keep = false) => {
      setForm(null);
      void work((_, now) => enter(part, part > 0 ? now : null, keep ? (now?.sim.run.state.vars ?? null) : null));
    },
    [enter, work],
  );

  const sim = playing?.sim ?? null;
  const receiveOf = (input: FlowInput, said: string | null, first: (current: SimSetup, state: SimState) => SimState = (_, state) => state) =>
    work(async (current, now) => (now ? { ...now, sim: (await simReceive(current, first(current, now.sim), input, said, answers)).sim } : null));

  const say = (words: string) =>
    void work(async (current, now) => {
      if (!now) return null;
      const running = now.sim.run.status === 'active';
      const wanted = startedBy(words, [...current.flows.values()], running);
      if (wanted) return { ...now, began: wanted.id, sim: await simBegin(current, now.sim, { flow: wanted.id, said: words }, answers) };
      if (simContinues(current, now.sim, { type: 'text', text: words })) return { ...now, sim: (await simReceive(current, now.sim, { type: 'text', text: words }, words, answers)).sim };
      const said = { ...now.sim, entries: [...now.sim.entries, { id: now.sim.seq + 1, kind: 'in' as const, text: words, at: Date.now() + now.sim.skew }], seq: now.sim.seq + 1 };
      return { ...now, sim: simNote(current, said, 'aside', bot.outside) };
    });

  const actions: BubbleActions = {
    option: (id, label) => void receiveOf({ type: 'choice', id, label }, label),
    location: () => void receiveOf({ type: 'location', lat: 41.0082, lng: 28.9784, address: t('botflow.sim.sampleAddress') }, t('botflow.sim.sharedLocation')),
    contact: () => void receiveOf({ type: 'contact', name: SAMPLE_CONTACT.name, phone: SAMPLE_CONTACT.phone }, t('botflow.sim.sharedContact')),
    order: (items) => void receiveOf({ type: 'order', items: items.map((item) => `1 × ${item}`).join(', '), total: '' }, t('botflow.sim.ordered')),
    form: (token) => {
      const key = readKey(token);
      const definition = (key && setup.flows.get(key.flow)?.definition) ?? { steps: [] };
      const step = key ? stepById(definition, key.step) : null;
      setForm({ token, step: step ? formOf(definition, step) : null });
    },
    link: (url) => {
      const own = readSimLink(url);
      if (!own) {
        void work(async (current, now) => (now ? { ...now, sim: simNote(current, now.sim, 'opened', url) } : null));
        return;
      }
      if (own.kind !== 'open') return;
      void receiveOf({ type: 'open', step: own.step }, null, (current, state) => {
        const step = stepById(current.flows.get(state.run.state.flow)?.definition ?? { steps: [] }, own.step);
        return simNote(current, state, 'opened', step ? destinationOf(state.run, step, own.part, simEnv(current, state)) : '');
      });
    },
  };

  const active = sim?.run.status === 'active';
  const waiting = active ? sim.run.state.waiting : null;
  const place = sim ? simStep(setup, sim) : null;
  const asks = place?.step.kind === 'ask' && waiting?.for === 'answer' ? place.step.type : null;
  const timed = Boolean(waiting?.until && TIMED.has(waiting.for));
  const quick: QuickAct[] = [
    ...(asks === 'location' ? [{ id: 'location', label: t('botflow.preview.sendLocation'), icon: 'location' as const, run: actions.location }] : []),
    ...(asks === 'contact' || asks === 'phone' ? [{ id: 'contact', label: t('botflow.preview.shareContact'), icon: 'users' as const, run: actions.contact }] : []),
    ...(asks === 'photo' ? [{ id: 'photo', label: t('botflow.sim.sendPhoto'), icon: 'image' as const, run: () => void receiveOf({ type: 'media', media: 'image', id: 'photo-1', caption: '' }, t('botflow.sim.sentPhoto')) }] : []),
    ...(waiting?.for === 'event' ? [{ id: 'event', label: t('botflow.sim.sendEvent'), icon: 'signal' as const, run: () => void receiveOf({ type: 'event', data: {} }, null, (current, state) => simNote(current, state, 'event', '')) }] : []),
    ...(timed
      ? [{ id: 'time', label: t(waiting?.for === 'time' ? 'botflow.sim.skipWait' : 'botflow.sim.skipTimeout'), icon: 'clock' as const, run: () => void work(async (current, now) => (now ? { ...now, sim: await simSkip(current, now.sim, answers) } : null)) }]
      : []),
  ];

  const noteText = (entry: Extract<SimEntry, { kind: 'note' }>): string => {
    if (entry.note === 'aside') return t(entry.text === 'flows' || (!entry.text && bot.outside === 'flows') ? 'botflow.sim.asideFlows' : active ? 'botflow.sim.aside' : 'botflow.sim.outside');
    if (entry.note === 'failed') return t('botflow.sim.failed', { reason: failureText(t, entry.text) || entry.text });
    return t(`botflow.sim.${entry.note}`, { text: entry.text });
  };

  const secrets = new Set([...flows.values()].flatMap((flow) => [...secretVariables(flow.definition)]));
  const { locale: tag, timeZone } = setup.format;
  return {
    entries: (sim?.entries ?? []).map((entry) =>
      entry.kind === 'out'
        ? { id: String(entry.id), kind: 'out', at: entry.at, out: entry.out, actions }
        : entry.kind === 'in'
          ? { id: String(entry.id), kind: 'in', at: entry.at, text: entry.text }
          : { id: String(entry.id), kind: 'note', at: entry.at, icon: NOTE_ICON[entry.note], text: noteText(entry), bad: BAD.has(entry.note) },
    ),
    status: busy ? t('botflow.sim.typing') : place && active ? t('botflow.sim.at', { step: stepName(place.step, t) }) : t('botflow.sim.preview'),
    typing: busy,
    busy,
    quick,
    code: waiting?.for === 'verify' ? (code) => void receiveOf({ type: 'verify', code }, null) : null,
    form,
    onForm: (input) => {
      const token = form?.token ?? '';
      setForm(null);
      if (input) void receiveOf({ type: 'form', token, values: input }, t('botflow.sim.sentForm'));
    },
    say: playing ? say : null,
    values: sim ? simValues(setup, sim).map((item) => ({ ...item, secret: secrets.has(item.name) })) : [],
    part: playing?.part ?? 0,
    started: playing !== null,
    place: active ? { flow: sim.run.state.flow, step: sim.run.state.step } : null,
    start,
    clock: (at) => new Date(at).toLocaleTimeString(tag, { hour: '2-digit', minute: '2-digit', timeZone }),
  };
}
