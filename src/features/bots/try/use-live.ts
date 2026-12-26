'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import useSWR from 'swr';
import type { PersonInput, TestEntry, TestMove, TestTalk, TestTargetView, TestView } from '@/core/botflow/live';
import { targetOver } from '@/core/botflow/live';
import { sendHint } from '@/core/whatsapp/hints';
import type { FormResult } from '@/features/settings/actions';
import type { Locale } from '@/shared/i18n/config';
import { useTranslator } from '@/shared/i18n/provider';
import type { Translator } from '@/shared/i18n/translate';
import { withBasePath } from '@/shared/lib/base-path';
import { useTimeZone } from '@/shared/lib/clock';
import type { IconName } from '@/shared/ui/icons';
import { failureText } from '../flows/bits';
import type { BubbleActions } from '../flows/bubble';
import { answerTestAction, endTestAction, moveTestAction } from '../test-actions';
import type { PhoneEntry, PhoneMark, PhoneSession, QuickAct } from './phone';

const BEAT_MS = 1_500;
const SOON_MS = 350;
const TYPING_MS = 25_000;

interface Look {
  test: TestView;
  talk: TestTalk | null;
}

async function read(url: string): Promise<Look> {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(response.status === 404 ? 'botflow.live.error.over' : 'botflow.live.error.read');
  return (await response.json()) as Look;
}

export function hintText(t: Translator, error: string | null): string {
  const hint = sendHint(error);
  return hint ? t(`botflow.live.hint.${hint}`) : '';
}

export function stateText(t: Translator, target: Pick<TestTargetView, 'state'>): string {
  return t(`botflow.live.state.${target.state}`);
}

const EVENT_ICON: Record<string, IconName> = { testPart: 'layers', undelivered: 'alert', flowError: 'alert', flowNote: 'bookmark', handoff: 'users', status: 'users', action: 'bot' };

function eventText(t: Translator, entry: TestEntry): string {
  const reason = failureText(t, entry.text) || entry.text;
  switch (entry.event) {
    case 'testPart':
      return t('botflow.sim.part', { text: entry.text });
    case 'undelivered':
      return t('bots.note.undelivered', { reason });
    case 'flowError':
      return t('botflow.note.failed', { step: entry.place?.step || '—', reason });
    case 'flowNote':
      return t('botflow.note.team', { text: entry.text });
    case 'handoff':
      return t('bots.note.handoff', { reason: entry.text });
    case 'status':
      return t('botflow.live.taken', { name: entry.author });
    default:
      return entry.text;
  }
}

function markOf(t: Translator, entry: TestEntry, clock: (at: number) => string): PhoneMark | null {
  const { delivery } = entry;
  if (!delivery) return null;
  const state = delivery.state === 'failed' || delivery.state === 'read' || delivery.state === 'delivered' ? delivery.state : 'sent';
  if (state === 'failed') return { state, text: t('botflow.live.mark.failed', { reason: delivery.error ?? '—' }), hint: hintText(t, delivery.error) };
  return { state, text: t(`botflow.live.mark.${state}`, { time: delivery.at ? clock(delivery.at) : '' }).trim(), hint: '' };
}

export interface LiveSession extends PhoneSession {
  test: TestView | null;
  target: TestTargetView | null;
  loading: boolean;
  error: string | null;
  clock: (at: number) => string;
  pick: (targetId: string) => void;
  move: (targets: string[] | 'all', move: TestMove) => Promise<FormResult>;
  end: () => Promise<FormResult>;
  place: { flow: string; step: string } | null;
}

export function useLive({ botId, testId, locale }: { botId: string; testId: string | null; locale: Locale }): LiveSession {
  const t = useTranslator();
  const timeZone = useTimeZone();
  const [chosen, setChosen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [form, setForm] = useState<PhoneSession['form']>(null);
  const { data, error, mutate } = useSWR(testId ? withBasePath(`/api/bots/tests/${testId}?target=${encodeURIComponent(chosen ?? '')}`) : null, read, {
    refreshInterval: (latest) => (!latest || latest.test.active ? BEAT_MS : 0),
    keepPreviousData: true,
    revalidateOnFocus: true,
    dedupingInterval: 200,
  });
  const test = data && data.test.id === testId ? data.test : null;
  const target = test ? (test.targets.find((item) => item.id === chosen) ?? test.targets[0] ?? null) : null;
  const talk = data?.talk && target && data.talk.target === target.id ? data.talk : null;
  const active = Boolean(test?.active);

  const clock = useCallback((at: number) => new Date(at).toLocaleTimeString(locale === 'tr' ? 'tr-TR' : 'en-GB', { hour: '2-digit', minute: '2-digit', timeZone }), [locale, timeZone]);
  const soon = useCallback(() => {
    void mutate();
    setTimeout(() => void mutate(), SOON_MS);
  }, [mutate]);

  const answer = useCallback(
    async (input: PersonInput) => {
      if (!testId || !target) return;
      setBusy(true);
      setProblem(null);
      try {
        const result = await answerTestAction(botId, testId, target.id, input);
        if (result && 'error' in result) setProblem(result.error);
        soon();
      } catch {
        setProblem('botflow.live.error.read');
      } finally {
        setBusy(false);
      }
    },
    [botId, soon, target, testId],
  );

  const entries = useMemo<PhoneEntry[]>(() => {
    const all = talk?.entries ?? [];
    const list = all.filter((entry, index) => !(entry.event === 'flowError' && all[index - 1]?.event === 'undelivered' && all[index - 1]?.text === entry.text));
    return list.map((entry): PhoneEntry => {
      if (entry.from === 'note') return { id: entry.id, kind: 'note', at: entry.at, icon: EVENT_ICON[entry.event ?? ''] ?? 'info', text: eventText(t, entry), bad: entry.event === 'undelivered' || entry.event === 'flowError', hint: entry.event === 'undelivered' ? hintText(t, entry.text) : '' };
      if (entry.from === 'person') return { id: entry.id, kind: 'in', at: entry.at, text: entry.text, ...(entry.panel ? { tag: t('botflow.live.fromPanel') } : {}) };
      const actions: BubbleActions = {
        option: (id, label) => void answer({ type: 'choice', id, label }),
        location: () => void answer({ type: 'location', lat: 41.0082, lng: 28.9784, address: t('botflow.sim.sampleAddress') }),
        contact: () => void answer({ type: 'contact', name: target?.name ?? '', phone: `+${target?.phone ?? ''}` }),
        order: (items) => void answer({ type: 'order', items: items.map((item) => `1 × ${item}`).join(', '), total: '' }),
        form: (token) => setForm({ token, step: entry.form }),
        link: (url) => {
          if (/\/api\/bots\/(?:go|verify|events)\//.test(url)) {
            if (url.includes('/api/bots/go/')) void answer({ type: 'open', step: entry.step });
            return;
          }
          if (/^https?:\/\//i.test(url)) window.open(url, '_blank', 'noopener,noreferrer');
        },
      };
      return { id: entry.id, kind: 'out', at: entry.at, out: entry.out ?? { type: 'text', text: entry.text }, ...(active ? { actions } : {}), ...(entry.from === 'team' ? { author: entry.author } : {}), mark: markOf(t, entry, clock) };
    });
  }, [active, answer, clock, t, talk, target?.name, target?.phone]);

  const last = talk?.entries.at(-1);
  const waiting = active ? (target?.waiting ?? null) : null;
  const [seenAt, setSeenAt] = useState(0);
  const lastId = last?.id ?? '';
  useEffect(() => {
    const timer = setTimeout(() => setSeenAt(Date.now()), 0);
    return () => clearTimeout(timer);
  }, [lastId, data]);
  const typing = active && target !== null && (target.state === 'sending' || (target.state === 'running' && last?.from === 'person' && seenAt - last.at < TYPING_MS));

  const quick: QuickAct[] = [
    ...(waiting?.ask === 'location' ? [{ id: 'location', label: t('botflow.preview.sendLocation'), icon: 'location' as const, run: () => void answer({ type: 'location', lat: 41.0082, lng: 28.9784, address: t('botflow.sim.sampleAddress') }) }] : []),
    ...(waiting?.ask === 'contact' || waiting?.ask === 'phone' ? [{ id: 'contact', label: t('botflow.preview.shareContact'), icon: 'users' as const, run: () => void answer({ type: 'contact', name: target?.name ?? '', phone: `+${target?.phone ?? ''}` }) }] : []),
    ...(waiting?.ask === 'photo' ? [{ id: 'photo', label: t('botflow.sim.sendPhoto'), icon: 'image' as const, run: () => void answer({ type: 'media', media: 'image', caption: '' }) }] : []),
    ...(waiting?.for === 'event' ? [{ id: 'event', label: t('botflow.sim.sendEvent'), icon: 'signal' as const, run: () => void answer({ type: 'event', data: {} }) }] : []),
    ...(waiting?.until ? [{ id: 'time', label: t(waiting.for === 'time' ? 'botflow.sim.skipWait' : 'botflow.sim.skipTimeout'), icon: 'clock' as const, run: () => void answer({ type: 'time' }) }] : []),
  ];

  return {
    test,
    target,
    loading: Boolean(testId) && !data && !error,
    error: problem ?? (error instanceof Error && !test ? error.message : null),
    clock,
    pick: (id) => {
      setForm(null);
      setChosen(id);
    },
    move: async (targets, change) => {
      if (!testId) return { error: 'botflow.live.error.over' };
      const result = await moveTestAction(botId, testId, targets, change);
      soon();
      return result;
    },
    end: async () => {
      if (!testId) return { error: 'botflow.live.error.over' };
      const result = await endTestAction(botId, testId);
      soon();
      return result;
    },
    entries,
    status: !target ? '' : target.state === 'running' && target.stepName ? t('botflow.sim.at', { step: target.stepName }) : stateText(t, target),
    typing,
    busy,
    quick: active && target && !targetOver(target.state) ? quick : [],
    code: waiting?.for === 'verify' ? (code) => void answer({ type: 'verify', code }) : null,
    form: active ? form : null,
    onForm: (input) => {
      const token = form?.token ?? '';
      setForm(null);
      if (input) void answer({ type: 'form', token, values: input });
    },
    say: active && target ? (text) => void answer({ type: 'text', text }) : null,
    values: (talk?.values ?? []).map((item) => ({ ...item, secret: false })),
    place: active && target?.state === 'running' && target.waiting ? { flow: target.waiting.flow, step: target.waiting.step } : null,
  };
}
