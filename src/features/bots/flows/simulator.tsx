'use client';

import type { ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FlowInput } from '@/core/botflow/engine';
import { destinationOf, formFields, readKey, startedBy } from '@/core/botflow/engine';
import type { FormField, FlowView, StepOf } from '@/core/botflow/model';
import { formOf, linkedFlows, secretVariables, stepById } from '@/core/botflow/model';
import type { SimAnswers, SimEntry, SimNote, SimSetup, SimState } from '@/core/botflow/sim';
import { readSimLink, simContinues, simEnter, simEnv, simNote, simReceive, simSkip, simStep, simValues } from '@/core/botflow/sim';
import { formatFor } from '@/core/botflow/text';
import type { Locale } from '@/shared/i18n/config';
import { useTranslator } from '@/shared/i18n/provider';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { cn } from '@/shared/lib/cn';
import { linkedFlowsAction, tryFlowClaudeAction, tryFlowRequestAction } from '../flow-actions';
import { flowWords } from '../flow-words';
import { errorText, failureText, stepName } from './bits';
import type { BubbleActions } from './bubble';
import { OutBubble, RichText } from './bubble';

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

type Quick = 'location' | 'contact' | 'photo' | 'event' | 'time';

const BAD = new Set<SimNote>(['requestFailed', 'claudeFailed', 'failed', 'wrong', 'late']);

export interface SimulatorProps {
  botId: string;
  flow: FlowView;
  linked: readonly FlowView[];
  given?: Readonly<Record<string, string>>;
  bot: { name: string; timeZone: string; outside: 'claude' | 'flows' };
  locale: Locale;
  from: { step: string | null; tick: number };
  real?: boolean;
  onStep: (step: string | null) => void;
}

function useSetup({ botId, flow, linked, given, bot, locale }: Pick<SimulatorProps, 'botId' | 'flow' | 'linked' | 'given' | 'bot' | 'locale'>): SimSetup {
  const [loaded, setLoaded] = useState<readonly FlowView[]>([]);
  const others = useMemo(() => new Map([...linked, ...loaded].map((item) => [item.id, item])), [linked, loaded]);
  const missing = linkedFlows(flow.definition).filter((id) => id !== flow.id && !others.has(id)).join(',');
  useEffect(() => {
    if (!missing) return;
    let live = true;
    linkedFlowsAction(botId, missing.split(','), flow.id).then(
      (more) => live && setLoaded((before) => [...before, ...more]),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [botId, flow.id, missing]);
  return useMemo(() => ({ flows: new Map([...others, [flow.id, flow]]), bot: bot.name, contact: SAMPLE_CONTACT, words: flowWords(locale), format: formatFor(locale, bot.timeZone), now: () => Date.now(), random: () => Math.random(), given }), [others, flow, given, bot.name, bot.timeZone, locale]);
}

export function Simulator({ botId, flow, linked, given, bot, locale, from, real = true, onStep }: SimulatorProps) {
  const t = useTranslator();
  const setup = useSetup({ botId, flow, linked, given, bot, locale });
  const [sim, setSim] = useState<SimState | null>(null);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState('');
  const [form, setForm] = useState<{ token: string; step: StepOf<'form'> | null } | null>(null);
  const [realRequest, setRealRequest] = useState(false);
  const [realClaude, setRealClaude] = useState(false);
  const [options, setOptions] = useState(false);
  const chat = useRef<HTMLDivElement>(null);
  const latest = useRef({ setup, sim, busy });
  useEffect(() => {
    latest.current = { setup, sim, busy };
  }, [setup, sim, busy]);

  const answers = useMemo<SimAnswers>(
    () => ({
      ...(realRequest
        ? {
            request: async (effect, flowId) => {
              const { setup: current, sim: running } = latest.current;
              const definition = current.flows.get(flowId)?.definition;
              if (!definition) return { ok: false, error: 'flow' };
              const result = await tryFlowRequestAction(botId, flowId, { definition, step: effect.step, vars: running?.run.state.vars ?? {} });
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

  const work = useCallback(async (job: (setup: SimSetup, sim: SimState | null) => Promise<SimState | null>) => {
    if (latest.current.busy) return;
    latest.current.busy = true;
    setBusy(true);
    try {
      const next = await job(latest.current.setup, latest.current.sim);
      if (next) setSim(next);
    } finally {
      latest.current.busy = false;
      setBusy(false);
    }
  }, []);

  const start = useCallback(
    (step: string | null, said?: string) =>
      work((current) => {
        const word = said ?? (step ? '' : (current.flows.get(flow.id)?.definition.settings.words[0] ?? ''));
        return simEnter(current, flow.id, step, answers, word);
      }),
    [answers, flow.id, work],
  );

  const began = useRef<number | null>(null);
  useEffect(() => {
    if (began.current === from.tick) return;
    began.current = from.tick;
    void start(from.step);
  }, [from, start]);

  const active = sim?.run.status === 'active';
  const at = active && sim.run.state.flow === flow.id ? sim.run.state.step : null;
  useEffect(() => onStep(at), [at, onStep]);
  useEffect(() => () => onStep(null), [onStep]);

  const size = sim?.entries.length ?? 0;
  useEffect(() => {
    const element = chat.current;
    if (element) element.scrollTo({ top: element.scrollHeight, behavior: size > 2 ? 'smooth' : 'auto' });
  }, [size, busy, form]);

  const give = (input: FlowInput, said: string | null) => work(async (current, before) => (before ? (await simReceive(current, before, input, said, answers)).sim : null));

  const say = () => {
    const words = text.trim();
    if (!words || busy) return;
    setText('');
    void work(async (current, before) => {
      const running = before?.run.status === 'active';
      const wanted = startedBy(words, [...current.flows.values()], running);
      if (wanted) return simEnter(current, wanted.id, null, answers, words);
      if (before && simContinues(current, before, { type: 'text', text: words })) return (await simReceive(current, before, { type: 'text', text: words }, words, answers)).sim;
      return before ? simNote(current, { ...before, entries: [...before.entries, { id: before.seq + 1, kind: 'in', text: words, at: Date.now() }], seq: before.seq + 1 }, 'aside', bot.outside) : null;
    });
  };

  const actions: BubbleActions = {
    option: (id, label) => void give({ type: 'choice', id, label }, label),
    location: () => void give({ type: 'location', lat: 41.0082, lng: 28.9784, address: t('botflow.sim.sampleAddress') }, t('botflow.sim.sharedLocation')),
    contact: () => void give({ type: 'contact', name: SAMPLE_CONTACT.name, phone: SAMPLE_CONTACT.phone }, t('botflow.sim.sharedContact')),
    order: (items) => void give({ type: 'order', items: items.map((item) => `1 × ${item}`).join(', '), total: '' }, t('botflow.sim.ordered')),
    form: (token) => {
      const key = readKey(token);
      const definition = (key && setup.flows.get(key.flow)?.definition) ?? { steps: [] };
      const step = key ? stepById(definition, key.step) : null;
      setForm({ token, step: step ? formOf(definition, step) : null });
    },
    link: (url) => {
      const own = readSimLink(url);
      if (!own) {
        void work(async (current, before) => (before ? simNote(current, before, 'opened', url) : null));
        return;
      }
      if (own.kind !== 'open') return;
      void work(async (current, before) => {
        if (!before) return null;
        const step = stepById(current.flows.get(before.run.state.flow)?.definition ?? { steps: [] }, own.step);
        const target = step ? destinationOf(before.run, step, own.part, simEnv(current, before)) : '';
        return (await simReceive(current, simNote(current, before, 'opened', target), { type: 'open', step: own.step }, null, answers)).sim;
      });
    },
  };

  const waiting = active ? sim.run.state.waiting : null;
  const place = sim ? simStep(setup, sim) : null;
  const asks = place?.step.kind === 'ask' && waiting?.for === 'answer' ? place.step.type : null;
  const secrets = new Set([...setup.flows.values()].flatMap((item) => [...secretVariables(item.definition)]));
  const values = sim ? simValues(setup, sim) : [];
  const timed = waiting?.until && sim && (waiting.for === 'time' || waiting.for === 'open' || waiting.for === 'event' || waiting.for === 'verify' || waiting.for === 'choice' || waiting.for === 'answer' || waiting.for === 'field' || waiting.for === 'form');

  const quick: { act: Quick; label: string; icon: IconName }[] = [
    ...(asks === 'location' ? [{ act: 'location' as const, label: t('botflow.preview.sendLocation'), icon: 'location' as const }] : []),
    ...(asks === 'contact' || asks === 'phone' ? [{ act: 'contact' as const, label: t('botflow.preview.shareContact'), icon: 'users' as const }] : []),
    ...(asks === 'photo' ? [{ act: 'photo' as const, label: t('botflow.sim.sendPhoto'), icon: 'image' as const }] : []),
    ...(waiting?.for === 'event' ? [{ act: 'event' as const, label: t('botflow.sim.sendEvent'), icon: 'signal' as const }] : []),
    ...(timed ? [{ act: 'time' as const, label: t(waiting?.for === 'time' ? 'botflow.sim.skipWait' : 'botflow.sim.skipTimeout'), icon: 'clock' as const }] : []),
  ];
  const quickly = (act: Quick) => {
    if (act === 'location') actions.location();
    else if (act === 'contact') actions.contact();
    else if (act === 'photo') void give({ type: 'media', media: 'image', id: 'photo-1', caption: '' }, t('botflow.sim.sentPhoto'));
    else if (act === 'event') void work(async (current, before) => (before ? (await simReceive(current, simNote(current, before, 'event', ''), { type: 'event', data: {} }, null, answers)).sim : null));
    else void work(async (current, before) => (before ? simSkip(current, before, answers) : null));
  };

  const noteText = (entry: Extract<SimEntry, { kind: 'note' }>): string => {
    if (entry.note === 'aside') return t(entry.text === 'flows' || (!entry.text && bot.outside === 'flows') ? 'botflow.sim.asideFlows' : active ? 'botflow.sim.aside' : 'botflow.sim.outside');
    if (entry.note === 'failed') return t('botflow.sim.failed', { reason: failureText(t, entry.text) || entry.text });
    return t(`botflow.sim.${entry.note}`, { text: entry.text });
  };

  return (
    <div className="bf-sim">
      <div className="bf-sim-bar">
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void start(null)}>
          <Icon name="refresh" size={13} />
          {t('botflow.sim.restart')}
        </button>
        <button type="button" className={cn('btn btn-sm btn-ghost', options && 'is-on')} aria-expanded={options} onClick={() => setOptions((value) => !value)}>
          <Icon name="settings" size={13} />
          {t('botflow.sim.options')}
        </button>
      </div>
      {options ? (
        <div className="bf-sim-options">
          {real ? (
            <>
              <label className="check bf-check">
                <input type="checkbox" checked={realRequest} onChange={(event) => setRealRequest(event.target.checked)} />
                <span>
                  {t('botflow.sim.realRequest')}
                  <small>{t('botflow.sim.realRequestHint')}</small>
                </span>
              </label>
              <label className="check bf-check">
                <input type="checkbox" checked={realClaude} onChange={(event) => setRealClaude(event.target.checked)} />
                <span>
                  {t('botflow.sim.realClaude')}
                  <small>{t('botflow.sim.realClaudeHint')}</small>
                </span>
              </label>
            </>
          ) : null}
          {values.length ? (
            <dl className="bf-values">
              {values.map((item) => (
                <div key={item.name}>
                  <dt>{item.name}</dt>
                  <dd>{secrets.has(item.name) ? '••••' : item.value || '—'}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="hint">{t('botflow.sim.noValues')}</p>
          )}
        </div>
      ) : null}
      <div className="wa-phone">
        <header className="wa-head">
          <span className="wa-avatar">
            <Icon name="bot" size={17} />
          </span>
          <span className="wa-who">
            <b className="trunc">{bot.name}</b>
            <small>{busy ? t('botflow.sim.typing') : place && active ? t('botflow.sim.at', { step: stepName(place.step, t) }) : t('botflow.sim.preview')}</small>
          </span>
        </header>
        <div ref={chat} className="wa-chat" role="log" aria-label={t('botflow.sim.chat')}>
          {sim?.entries.map((entry) =>
            entry.kind === 'out' ? (
              <OutBubble key={entry.id} out={entry.out} actions={actions} time={clock(entry.at, setup)} clock={(at) => clock(at, setup)} />
            ) : entry.kind === 'in' ? (
              <div key={entry.id} className="wa-in">
                <div className="wa-bubble">
                  <p>
                    <RichText text={entry.text} />
                  </p>
                  <time>{clock(entry.at, setup)}</time>
                </div>
              </div>
            ) : (
              <div key={entry.id} className={cn('wa-note', BAD.has(entry.note) && 'is-bad')}>
                <Icon name={NOTE_ICON[entry.note]} size={12} />
                <span>{noteText(entry)}</span>
              </div>
            ),
          )}
          {busy ? (
            <div className="wa-out">
              <div className="wa-bubble wa-typing">
                <i />
                <i />
                <i />
              </div>
            </div>
          ) : null}
        </div>
        {waiting?.for === 'verify' ? <CodeBox key={sim?.seq} busy={busy} onCode={(code) => void give({ type: 'verify', code }, null)} /> : null}
        {form ? <FormBox key={form.token} step={form.step} onClose={() => setForm(null)} onSend={(input) => (setForm(null), void give({ type: 'form', token: form.token, values: input }, t('botflow.sim.sentForm')))} /> : null}
        {quick.length ? (
          <div className="wa-quick">
            {quick.map((item) => (
              <button key={item.act} type="button" className="chip-btn" disabled={busy} onClick={() => quickly(item.act)}>
                <Icon name={item.icon} size={12} />
                {item.label}
              </button>
            ))}
          </div>
        ) : null}
        <form
          className="wa-compose"
          onSubmit={(event) => {
            event.preventDefault();
            say();
          }}
        >
          <input value={text} placeholder={t('botflow.sim.write')} aria-label={t('botflow.sim.write')} onChange={(event) => setText(event.target.value)} />
          <button type="submit" disabled={!text.trim() || busy} aria-label={t('botflow.sim.send')}>
            <Icon name="send" size={16} />
          </button>
        </form>
      </div>
      <p className="hint">{t('botflow.sim.hint')}</p>
    </div>
  );
}

function clock(at: number, setup: SimSetup): string {
  return new Date(at).toLocaleTimeString(setup.format.locale, { hour: '2-digit', minute: '2-digit', timeZone: setup.format.timeZone });
}

function CodeBox({ busy, onCode }: { busy: boolean; onCode: (code: string) => void }) {
  const t = useTranslator();
  const [code, setCode] = useState('');
  return (
    <form
      className="wa-code"
      onSubmit={(event) => {
        event.preventDefault();
        if (code.trim()) onCode(code.trim());
      }}
    >
      <span>{t('botflow.sim.verifyPage')}</span>
      <input className="input input-sm mono" inputMode="numeric" value={code} placeholder={t('botflow.verify.code')} aria-label={t('botflow.verify.code')} onChange={(event) => setCode(event.target.value)} />
      <button type="submit" className="btn btn-sm btn-primary" disabled={busy || !code.trim()}>
        {t('botflow.verify.send')}
      </button>
    </form>
  );
}

function FormBox({ step, onSend, onClose }: { step: StepOf<'form'> | null; onSend: (values: Record<string, unknown>) => void; onClose: () => void }) {
  const t = useTranslator();
  const [at, setAt] = useState(0);
  const screens = step?.screens.filter((screen) => screen.fields.length) ?? [];
  const screen = screens[at];
  const fields = step && screen ? formFields({ ...step, screens: [screen] }) : [];
  const last = at >= screens.length - 1;
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [raw, setRaw] = useState('{\n  "field": "value"\n}');
  const [wrong, setWrong] = useState(false);
  const set = (name: string, value: unknown) => setValues((before) => ({ ...before, [name]: value }));
  const missing = fields.some((field) => field.required && (field.type === 'consent' ? values[field.id] !== true : Array.isArray(values[field.id]) ? !(values[field.id] as string[]).length : !values[field.id]));
  const control = (field: FormField): ReactNode => {
    if (field.type === 'consent')
      return (
        <label className="check">
          <input type="checkbox" checked={values[field.id] === true} onChange={(event) => set(field.id, event.target.checked)} />
          {field.label}
        </label>
      );
    if (field.type === 'choice' || field.type === 'choices') {
      const chosen = field.type === 'choices' ? ((values[field.id] as string[] | undefined) ?? []) : [];
      return field.options.map((option) => (
        <label key={option.id} className="check">
          <input
            type={field.type === 'choice' ? 'radio' : 'checkbox'}
            name={field.id}
            checked={field.type === 'choice' ? values[field.id] === option.id : chosen.includes(option.id)}
            onChange={() => set(field.id, field.type === 'choice' ? option.id : chosen.includes(option.id) ? chosen.filter((item) => item !== option.id) : [...chosen, option.id])}
          />
          {option.label}
        </label>
      ));
    }
    const type = field.type === 'number' ? 'number' : field.type === 'email' ? 'email' : field.type === 'phone' ? 'tel' : field.type === 'date' ? 'date' : 'text';
    const value = String(values[field.id] ?? '');
    return field.type === 'paragraph' ? <textarea className="textarea is-text" rows={2} value={value} aria-label={field.label} onChange={(event) => set(field.id, event.target.value)} /> : <input className="input input-sm" type={type} value={value} aria-label={field.label} onChange={(event) => set(field.id, event.target.value)} />;
  };
  return (
    <form
      className="wa-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (fields.length) {
          if (missing) return;
          if (last) onSend(values);
          else setAt(at + 1);
          return;
        }
        try {
          const parsed: unknown = JSON.parse(raw);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('shape');
          onSend(parsed as Record<string, unknown>);
        } catch {
          setWrong(true);
        }
      }}
    >
      <div className="wa-form-head">
        {at > 0 ? (
          <button type="button" className="icon-btn" aria-label={t('botflow.sim.formBack')} onClick={() => setAt(at - 1)}>
            <Icon name="chevron" size={14} style={{ transform: 'rotate(180deg)' }} />
          </button>
        ) : null}
        <b className="trunc">{screen?.title || t('botflow.sim.formTitle')}</b>
        {screens.length > 1 ? <small>{t('botflow.sim.formScreen', { number: at + 1, count: screens.length })}</small> : null}
        <button type="button" className="icon-btn" aria-label={t('common.close')} onClick={onClose}>
          <Icon name="x" size={14} />
        </button>
      </div>
      <div className="wa-form-body">
        {screen?.text ? <p className="small">{screen.text}</p> : null}
        {fields.length ? (
          fields.map((field) => (
            <div key={field.id} className="field">
              {field.type === 'consent' ? null : (
                <span className="label">
                  {field.label}
                  {field.required ? ' *' : ''}
                </span>
              )}
              {control(field)}
            </div>
          ))
        ) : (
          <div className="field">
            <span className="label">{t('botflow.sim.formJson')}</span>
            <textarea className="textarea" rows={5} value={raw} aria-invalid={wrong} aria-label={t('botflow.sim.formJson')} onChange={(event) => (setRaw(event.target.value), setWrong(false))} />
            {wrong ? <span className="error-text xs">{t('botflow.sim.formWrong')}</span> : null}
          </div>
        )}
      </div>
      <button type="submit" className="btn btn-sm btn-primary" disabled={fields.length > 0 && missing}>
        {screen?.button || t(last ? 'botflow.sim.sendForm' : 'botflow.sheet.word.next')}
      </button>
    </form>
  );
}

