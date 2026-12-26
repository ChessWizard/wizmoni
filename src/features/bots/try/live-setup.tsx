'use client';

import Link from 'next/link';
import { useId, useState, useTransition } from 'react';
import useSWR from 'swr';
import type { FlowIssue } from '@/core/botflow/check';
import { isPublicBase } from '@/core/botflow/check';
import type { TestStart } from '@/core/botflow/live';
import { MAX_TEST_TARGETS, readNumbers } from '@/core/botflow/live';
import type { FlowForm, FlowView } from '@/core/botflow/model';
import type { FlowPart } from '@/core/botflow/part';
import { isWhole, opensWith, partProblem } from '@/core/botflow/part';
import { useAllowed } from '@/features/access/components/access-provider';
import type { FlowNumber } from '@/services/bots/flow-views';
import { useTranslator } from '@/shared/i18n/provider';
import { useNow } from '@/shared/lib/clock';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { Chip, Notice } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { errorText, stepName } from '../flows/bits';
import { deleteTestAction, deleteTestNumberAction, startLiveTestAction, testDeskAction } from '../test-actions';

const WINDOW_MS = 24 * 3_600_000;

interface Person {
  name: string;
  phone: string;
}

export interface LivePlan {
  parts: readonly FlowPart[];
  flows: ReadonlyMap<string, FlowView>;
  values: Readonly<Record<string, string>>;
  draft: { id: string; form: FlowForm } | null;
  issues: { flow: string; name: string; issues: FlowIssue[] }[];
}

export function LiveSetup({ bot, numbers, plan, onTest }: { bot: { id: string; name: string; enabled: boolean }; numbers: readonly FlowNumber[]; plan: LivePlan; onTest: (id: string, waits: boolean) => void }) {
  const t = useTranslator();
  const format = useFormat();
  const allowed = useAllowed();
  const now = useNow();
  const id = useId();
  const desk = useSWR(['bot-test-desk', bot.id], () => testDeskAction(bot.id), { revalidateOnFocus: false });
  const [channelId, setChannelId] = useState('');
  const [added, setAdded] = useState<Person[]>([]);
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);
  const [text, setText] = useState('');
  const [wrong, setWrong] = useState<string[]>([]);
  const [keep, setKeep] = useState(true);
  const [begin, setBegin] = useState<TestStart>('now');
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<{ error: string; detail?: string } | null>(null);
  const [pending, start] = useTransition();

  const channel = numbers.find((item) => item.id === channelId) ?? numbers.find((item) => item.enabled) ?? numbers[0];
  const saved = desk.data?.numbers ?? [];
  const known = new Set(saved.map((item) => item.phone));
  const people = [...saved.map((item) => ({ ...item, stored: true })), ...added.filter((item) => !known.has(item.phone)).map((item) => ({ ...item, id: item.phone, heard: {} as Record<string, number>, stored: false }))];
  const chosen = people.filter((item) => (picked ? picked.has(item.phone) : people.length === 1));
  const openUntil = (person: (typeof people)[number]) => {
    const heard = channel ? person.heard[channel.id] : undefined;
    return heard && heard + WINDOW_MS > now ? heard + WINDOW_MS : null;
  };
  const closed = chosen.filter((person) => openUntil(person) === null);
  const first = plan.parts[0] ? plan.flows.get(plan.parts[0].flow) : undefined;
  const opens = first ? opensWith(first.definition, plan.parts[0]) : 'free';
  const problems = plan.parts.flatMap((part) => {
    const flow = plan.flows.get(part.flow);
    const problem = flow ? partProblem(flow.definition, part) : null;
    return problem ? [{ name: flow?.name ?? '', problem }] : [];
  });
  const templates = plan.parts.some((part) => plan.flows.get(part.flow)?.definition.steps.some((step) => step.kind === 'template'));
  const ready = Boolean(channel && chosen.length && chosen.length <= MAX_TEST_TARGETS && plan.parts.length && plan.parts.every((part) => plan.flows.has(part.flow)) && !problems.length);

  const toggle = (phone: string) => {
    const next = new Set(chosen.map((item) => item.phone));
    if (next.has(phone)) next.delete(phone);
    else next.add(phone);
    setPicked(next);
  };
  const add = () => {
    const read = readNumbers(text);
    setWrong(read.wrong);
    if (!read.numbers.length) return;
    setAdded((before) => [...before.filter((item) => !read.numbers.some((next) => next.phone === item.phone)), ...read.numbers]);
    setPicked(new Set([...chosen.map((item) => item.phone), ...read.numbers.map((item) => item.phone)]));
    setText(read.wrong.join('\n'));
  };
  const send = () =>
    start(async () => {
      if (!channel) return;
      setError(null);
      const result = await startLiveTestAction(bot.id, {
        channelId: channel.id,
        start: begin,
        parts: [...plan.parts],
        draft: plan.draft,
        numbers: chosen.map(({ name, phone }) => ({ name, phone })),
        values: { ...plan.values },
        keep: keep && chosen.some((item) => !item.stored),
      });
      setAsking(false);
      if ('error' in result) return setError(result);
      setAdded([]);
      void desk.mutate();
      onTest(result.id, begin === 'message');
    });
  const drop = (work: () => Promise<unknown>) =>
    start(async () => {
      setError(null);
      const result = (await work()) as { error?: string } | undefined;
      if (result?.error) setError({ error: result.error });
      await desk.mutate();
    });

  if (!channel)
    return (
      <Notice tone="warn">
        {t('botflow.live.noNumber')} {allowed('bots.channels') ? <Link href={`/bots/${bot.id}?tab=channels`}>{t('botflow.list.toChannels')}</Link> : null}
      </Notice>
    );

  const partText = (part: FlowPart) => {
    const flow = plan.flows.get(part.flow);
    if (!flow) return '…';
    if (isWhole(part)) return flow.name;
    const nameOf = (stepId: string) => {
      const step = flow.definition.steps.find((item) => item.id === stepId);
      return step ? stepName(step, t) : '—';
    };
    const from = nameOf(part.from || flow.definition.start);
    return part.to ? t('botflow.live.partRange', { flow: flow.name, from, to: nameOf(part.to) }) : t('botflow.live.partFrom', { flow: flow.name, from });
  };

  if (asking)
    return (
      <section className="bt-ask" aria-label={t('botflow.live.askTitle')}>
        <h4>{t(begin === 'now' ? 'botflow.live.askTitle' : 'botflow.live.askTitleWait')}</h4>
        <p className="small">{t(begin === 'now' ? 'botflow.live.ask' : 'botflow.live.askWait', { count: chosen.length, number: channel.phone ? `+${channel.phone}` : t('botflow.live.thisNumber') })}</p>
        <ul className="bt-ask-people">
          {chosen.map((person) => (
            <li key={person.phone}>
              <Icon name="phone" size={12} />
              <span className="trunc">{person.name || `+${person.phone}`}</span>
              {person.name ? <small className="mono">{`+${person.phone}`}</small> : null}
            </li>
          ))}
        </ul>
        <ol className="bt-ask-plan">
          {plan.parts.map((part, index) => (
            <li key={index}>{partText(part)}</li>
          ))}
        </ol>
        <p className="hint">{t('botflow.live.askReal')}</p>
        {templates ? <Notice tone="info">{t('botflow.live.cost')}</Notice> : null}
        <div className="row wrap">
          <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={send}>
            <Icon name={pending ? 'refresh' : begin === 'now' ? 'send' : 'play'} size={13} className={pending ? 'spin' : undefined} />
            {t(begin === 'now' ? 'botflow.live.sendNow' : 'botflow.live.startWaiting')}
          </button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => setAsking(false)}>
            {t('common.back')}
          </button>
        </div>
      </section>
    );

  const tests = desk.data?.tests ?? [];
  return (
    <div className="bt-form">
      <p className="hint">{t('botflow.live.lede')}</p>
      {numbers.length > 1 ? (
        <div className="field">
          <label htmlFor={`${id}-channel`}>{t('botflow.live.from')}</label>
          <SelectBox id={`${id}-channel`} className="select input-sm" value={channel.id} onChange={(event) => setChannelId(event.target.value)}>
            {numbers.map((item) => (
              <option key={item.id} value={item.id}>
                {[item.phone ? `+${item.phone}` : t('botflow.live.thisNumber'), t(`whatsapp.via.${item.via}`), item.enabled ? '' : t('common.disabled')].filter(Boolean).join(' · ')}
              </option>
            ))}
          </SelectBox>
        </div>
      ) : (
        <p className="bt-from">
          <Icon name="phone" size={13} />
          <span>{t('botflow.live.fromOne', { number: channel.phone ? `+${channel.phone}` : t('botflow.live.thisNumber'), via: t(`whatsapp.via.${channel.via}`) })}</span>
        </p>
      )}
      <fieldset className="bt-people">
        <legend>{t('botflow.live.to')}</legend>
        {desk.error ? <p className="error-text small">{t('botflow.live.error.read')}</p> : null}
        {people.length ? (
          <ul>
            {people.map((person) => {
              const until = openUntil(person);
              const on = chosen.includes(person);
              return (
                <li key={person.phone} className={cn(on && 'is-on')}>
                  <label className="check">
                    <input type="checkbox" checked={on} onChange={() => toggle(person.phone)} />
                    <span>
                      <b className="trunc">{person.name || `+${person.phone}`}</b>
                      <small>
                        {person.name ? `+${person.phone} · ` : ''}
                        {until ? t('botflow.live.windowOpen', { time: format.dateTime(until) }) : t('botflow.live.windowClosed')}
                      </small>
                    </span>
                  </label>
                  <button
                    type="button"
                    className="icon-btn"
                    disabled={pending}
                    aria-label={t('botflow.live.forget', { name: person.name || `+${person.phone}` })}
                    title={t('botflow.live.forget', { name: person.name || `+${person.phone}` })}
                    onClick={() => (person.stored ? drop(() => deleteTestNumberAction(bot.id, person.id)) : setAdded((before) => before.filter((item) => item.phone !== person.phone)))}
                  >
                    <Icon name="x" size={13} />
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}
        <div className="bt-add">
          <textarea className="textarea is-text" rows={2} value={text} maxLength={4000} placeholder={t('botflow.live.addPlaceholder')} aria-label={t('botflow.live.add')} onChange={(event) => (setText(event.target.value), setWrong([]))} />
          <button type="button" className="btn btn-sm" disabled={!text.trim()} onClick={add}>
            <Icon name="plus" size={13} />
            {t('botflow.live.add')}
          </button>
        </div>
        {wrong.length ? <p className="error-text xs">{t('botflow.live.wrongNumbers', { list: wrong.slice(0, 3).join(', ') })}</p> : <p className="hint">{t('botflow.live.addHint')}</p>}
        {added.some((item) => !known.has(item.phone)) ? (
          <label className="check bf-check">
            <input type="checkbox" checked={keep} onChange={(event) => setKeep(event.target.checked)} />
            <span>{t('botflow.live.keepNumbers')}</span>
          </label>
        ) : null}
        {chosen.length > MAX_TEST_TARGETS ? <p className="error-text xs">{t('botflow.live.error.tooMany')}</p> : null}
      </fieldset>
      <fieldset className="bt-begin" role="radiogroup">
        <legend>{t('botflow.live.begin')}</legend>
        {(['now', 'message'] as const).map((value) => (
          <label key={value} className="check bf-check">
            <input type="radio" name={`${id}-begin`} checked={begin === value} onChange={() => setBegin(value)} />
            <span>
              {t(`botflow.live.begin.${value}`)}
              <small>{t(`botflow.live.beginHint.${value}`)}</small>
            </span>
          </label>
        ))}
      </fieldset>
      {begin === 'now' && closed.length && opens !== 'template' ? <Notice tone="warn">{t(opens === 'mixed' ? 'botflow.live.closedMixed' : 'botflow.live.closed', { count: closed.length })}</Notice> : null}
      {!isPublicBase(channel.base) ? <Notice tone="warn">{t('botflow.live.noPublic')}</Notice> : channel.heardAt === null ? <Notice tone="warn">{t('botflow.live.neverHeard')}</Notice> : null}
      {plan.issues.map((item) => (
        <Notice key={item.flow} tone="warn">
          {t('botflow.live.issues', { flow: item.name, count: item.issues.length })}
        </Notice>
      ))}
      {!bot.enabled || !channel.enabled ? <p className="hint">{t('botflow.live.botOff')}</p> : null}
      {problems.map((item, index) => (
        <p key={index} className="error-text small">
          {[item.name, t(`botflow.live.error.part.${item.problem}`)].filter(Boolean).join(': ')}
        </p>
      ))}
      {error ? (
        <p className="error-text small" role="alert">
          {[errorText(t, error.error), error.detail].filter(Boolean).join(' · ')}
        </p>
      ) : null}
      <button type="button" className="btn btn-primary" disabled={!ready || pending} onClick={() => (setError(null), setAsking(true))}>
        <Icon name="play" size={14} />
        {t('botflow.live.review')}
      </button>
      {tests.length ? (
        <section className="bt-recent">
          <h4>{t('botflow.live.recent')}</h4>
          <ul>
            {tests.map((test) => (
              <li key={test.id}>
                <button type="button" className="bt-recent-open" onClick={() => onTest(test.id, false)}>
                  <b className="trunc">{test.parts.map((part) => part.name || '—').join(' → ')}</b>
                  <small>
                    {[format.dateTime(test.createdAt), t('botflow.live.people', { count: test.targets.length }), test.by].filter(Boolean).join(' · ')}
                  </small>
                </button>
                {test.active ? <Chip tone="ok">{t('botflow.live.running')}</Chip> : null}
                <button type="button" className="icon-btn" disabled={pending} aria-label={t('botflow.live.deleteTest')} title={t('botflow.live.deleteTest')} onClick={() => drop(() => deleteTestAction(bot.id, test.id))}>
                  <Icon name="trash" size={13} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
