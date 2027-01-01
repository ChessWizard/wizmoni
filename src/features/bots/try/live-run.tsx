'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import type { TargetState, TestMove, TestPartView, TestTargetView } from '@/core/botflow/live';
import { targetOver } from '@/core/botflow/live';
import { qrSvg } from '@/core/qr';
import type { FormResult } from '@/features/settings/actions';
import { useTranslator } from '@/shared/i18n/provider';
import type { Translator } from '@/shared/i18n/translate';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { Chip } from '@/shared/ui/primitives';
import { errorText, failureHint, failureText, startLink } from '../flows/bits';
import type { LiveSession } from './use-live';
import { stateText } from './use-live';

const STATE_TONE: Record<TargetState, 'ok' | 'warn' | 'crit' | 'info' | 'muted'> = { waiting: 'info', sending: 'info', running: 'ok', done: 'ok', stopped: 'muted', handoff: 'warn', expired: 'muted', failed: 'crit' };

function partTitle(part: TestPartView, t: Translator): string {
  if (!part.from && !part.to) return part.name || '—';
  if (part.from && part.from === part.to) return t('botflow.live.partFrom', { flow: part.name, from: part.fromName || '—' });
  return part.to ? t('botflow.live.partRange', { flow: part.name, from: part.fromName || '—', to: part.toName || '—' }) : t('botflow.live.partFrom', { flow: part.name, from: part.fromName || '—' });
}

function problemOf(target: TestTargetView, t: Translator): string {
  if (!target.error) return '';
  const known = `botflow.live.failure.${target.error}`;
  return known === 'botflow.live.failure.channel' || known === 'botflow.live.failure.flow' ? t(known) : failureText(t, target.error) || target.error;
}

export function LiveRun({ botId, live, onNew }: { botId: string; live: LiveSession; onNew: () => void }) {
  const t = useTranslator();
  const format = useFormat();
  const [everyone, setEveryone] = useState(false);
  const [asking, setAsking] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const { test, target } = live;
  if (!test || !target)
    return (
      <div className="bt-run">
        <p className={live.error ? 'error-text small' : 'hint'}>{live.error ? errorText(t, live.error) : t('botflow.live.loading')}</p>
        <button type="button" className="btn btn-sm" onClick={onNew}>
          {t('botflow.live.new')}
        </button>
      </div>
    );
  const many = test.targets.length > 1;
  const run = (work: () => Promise<FormResult>) =>
    start(async () => {
      setProblem(null);
      setAsking(null);
      const result = await work();
      if (result && 'error' in result) setProblem(result.error);
    });
  const move = (change: TestMove) => run(() => live.move(many && everyone ? 'all' : [target.id], change));
  const last = target.part + 1 >= test.parts.length;
  const waits = test.active && target.state === 'waiting';
  const link = waits && test.channel?.phone ? startLink(test.channel.phone, '') : '';
  const svg = link ? qrSvg(link, 'M') : null;
  const error = problemOf(target, t);
  const hint = failureHint(t, target.error);
  const asked = asking === null ? null : test.parts[asking];
  return (
    <div className="bt-run">
      <div className="bt-run-head">
        <Chip tone={test.active ? 'ok' : 'muted'}>{t(test.active ? 'botflow.live.running' : 'botflow.live.over')}</Chip>
        <small>{test.active ? t('botflow.live.endsAt', { time: format.dateTime(test.endsAt) }) : t('botflow.live.endedAt', { time: format.dateTime(test.endedAt ?? test.endsAt) })}</small>
        <span className="row">
          {test.active ? (
            <button type="button" className="btn btn-sm" disabled={pending} onClick={() => run(live.end)}>
              <Icon name="stop" size={13} />
              {t('botflow.live.end')}
            </button>
          ) : null}
          <button type="button" className="btn btn-sm btn-ghost" onClick={onNew}>
            <Icon name="plus" size={13} />
            {t('botflow.live.new')}
          </button>
        </span>
      </div>
      <ul className="bt-targets" aria-label={t('botflow.live.to')}>
        {test.targets.map((item) => (
          <li key={item.id}>
            <button type="button" className={cn('bt-target', item.id === target.id && 'is-on')} aria-pressed={item.id === target.id} onClick={() => live.pick(item.id)}>
              <i className={`is-${STATE_TONE[item.state]}`} aria-hidden="true" />
              <span>
                <b className="trunc">{item.name || `+${item.phone}`}</b>
                <small className="trunc">
                  {stateText(t, item)}
                  {item.failed ? ` · ${t('botflow.live.undelivered', { count: item.failed })}` : ''}
                </small>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {waits ? (
        <div className="bt-wait">
          {svg ? <div className="bf-qr" role="img" aria-label={t('botflow.live.qr')} dangerouslySetInnerHTML={{ __html: svg }} /> : null}
          <div className="stack-xs">
            <b>{t('botflow.live.waitTitle')}</b>
            <p className="hint">{t('botflow.live.waitText', { number: test.channel?.phone ? `+${test.channel.phone}` : t('botflow.live.thisNumber') })}</p>
            {link ? (
              <a className="small" href={link} target="_blank" rel="noopener noreferrer">
                {link}
              </a>
            ) : null}
          </div>
        </div>
      ) : null}
      {error ? (
        <div className="bt-failed" role="status">
          <p className="error-text small">{error}</p>
          {hint ? <p className="small">{hint}</p> : null}
        </div>
      ) : null}
      {target.state === 'handoff' && target.conversationId ? (
        <p className="small">
          {t('botflow.live.handoff')} <Link href={`/bots/${botId}/conversations/${target.conversationId}`}>{t('botflow.live.openConversation')}</Link>
        </p>
      ) : null}
      {test.active ? (
        <div className="bt-moves">
          {many ? (
            <label className="check">
              <input type="checkbox" checked={everyone} onChange={(event) => setEveryone(event.target.checked)} />
              <span>{t('botflow.live.everyone', { count: test.targets.length })}</span>
            </label>
          ) : null}
          <ol className="bt-steps">
            {test.parts.map((part, index) => (
              <li key={index}>
                <button type="button" className={cn(index === target.part && 'is-on')} disabled={pending} title={t('botflow.live.startPart', { flow: partTitle(part, t) })} onClick={() => setAsking(index)}>
                  <span className="bt-number">{index + 1}</span>
                  <span className="trunc">{partTitle(part, t)}</span>
                  <Icon name="play" size={11} />
                </button>
              </li>
            ))}
          </ol>
          {asked && asking !== null ? (
            <div className="bt-ask" role="group" aria-label={t('botflow.live.askTitle')}>
              <p className="small">{t(many && everyone ? 'botflow.live.againAll' : 'botflow.live.again', { flow: partTitle(asked, t), name: target.name || `+${target.phone}`, count: test.targets.length })}</p>
              <div className="row wrap">
                <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={() => move({ type: 'start', part: asking, keep: asking > 0 })}>
                  <Icon name="send" size={13} />
                  {t('botflow.live.sendNow')}
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAsking(null)}>
                  {t('common.cancel')}
                </button>
              </div>
            </div>
          ) : (
            <div className="row wrap">
              <button type="button" className="btn btn-sm" disabled={pending} onClick={() => setAsking(0)}>
                <Icon name="refresh" size={13} />
                {t('botflow.sim.restart')}
              </button>
              {last ? null : (
                <button type="button" className="btn btn-sm" disabled={pending} onClick={() => setAsking(target.part + 1)}>
                  <Icon name="play" size={13} />
                  {t('botflow.try.next')}
                </button>
              )}
              {targetOver(target.state) && !(many && everyone) ? null : (
                <button type="button" className="btn btn-sm btn-ghost" disabled={pending} onClick={() => move({ type: 'stop' })}>
                  <Icon name="stop" size={13} />
                  {t('botflow.live.stop')}
                </button>
              )}
            </div>
          )}
        </div>
      ) : null}
      {problem || live.error ? (
        <p className="error-text small" role="alert">
          {errorText(t, problem ?? live.error ?? '')}
        </p>
      ) : null}
      {test.active ? <p className="hint">{t('botflow.live.panelHint')}</p> : null}
    </div>
  );
}
