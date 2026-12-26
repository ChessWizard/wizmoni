'use client';

import Link from 'next/link';
import { useTransition } from 'react';
import type { ReactNode } from 'react';
import type { Feature } from '@/core/auth/features';
import type { AdviceKind, AdvicePayload, AdviceStatus, AdviceStepView } from '@/core/bots/advice';
import { adviceTargetName } from '@/core/bots/advice';
import { describeError } from '@/core/format/errors';
import { useAllowed } from '@/features/access/components/access-provider';
import { ADVICE_FIELD_KEY, LONG_FIELDS, settingText } from '@/shared/i18n/bot-texts';
import { useTranslator } from '@/shared/i18n/provider';
import type { MessageKey, Translator } from '@/shared/i18n/translate';
import { hasKey } from '@/shared/i18n/translate';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { InlineMarkdown, Markdown } from '@/shared/ui/markdown';
import type { Tone } from '@/shared/ui/primitives';
import { Chip } from '@/shared/ui/primitives';
import { applyAdviceStepAction, decideAdviceStepAction } from '../advisor-actions';
import { placeHref } from '../links';

const ICON: Record<AdviceKind, IconName> = {
  'bot.settings': 'settings',
  'bot.switch': 'bot',
  'bot.create': 'bot',
  'knowledge.save': 'book',
  'knowledge.remove': 'book',
  'flow.create': 'split',
  'flow.change': 'split',
  'flow.publish': 'split',
  'flow.switch': 'split',
  task: 'list',
};

const NEEDS: Partial<Record<AdviceKind, Feature>> = {
  'bot.settings': 'bots.manage',
  'bot.switch': 'bots.manage',
  'bot.create': 'bots.manage',
  'knowledge.save': 'bots.knowledge',
  'knowledge.remove': 'bots.knowledge',
  'flow.create': 'bots.flows.edit',
  'flow.change': 'bots.flows.edit',
  'flow.publish': 'bots.flows.publish',
  'flow.switch': 'bots.flows.publish',
};

const TONE: Record<AdviceStatus, Tone> = { open: 'accent', done: 'ok', dismissed: 'muted', failed: 'crit' };

export function shownError(error: string, t: Translator): string {
  return hasKey(error) ? t(error as MessageKey) : error;
}

function titleOf(payload: AdvicePayload, t: Translator): string {
  const { input } = payload;
  const params = { name: adviceTargetName(payload), bot: payload.bot?.name ?? '' };
  switch (input.kind) {
    case 'task':
      return input.title;
    case 'bot.switch':
      return t(input.on ? 'bots.advisor.title.botOn' : 'bots.advisor.title.botOff', params);
    case 'flow.switch':
      return t(input.on ? 'bots.advisor.title.flowOn' : 'bots.advisor.title.flowOff', params);
    case 'knowledge.save':
      return t(payload.entry ? 'bots.advisor.title.entryRewrite' : 'bots.advisor.title.entryAdd', params);
    case 'knowledge.remove':
      return t('bots.advisor.title.entryRemove', params);
    case 'bot.settings':
      return t('bots.advisor.title.settings', params);
    case 'bot.create':
      return t('bots.advisor.title.botCreate', params);
    case 'flow.create':
      return t('bots.advisor.title.flowCreate', params);
    case 'flow.change':
      return t('bots.advisor.title.flowChange', params);
    default:
      return t('bots.advisor.title.flowPublish', params);
  }
}

function applyKey(payload: AdvicePayload): MessageKey {
  const { input } = payload;
  if (input.kind === 'bot.switch') return input.on ? 'bots.enable' : 'bots.disable';
  if (input.kind === 'flow.switch') return input.on ? 'botflow.list.turnOn' : 'botflow.list.turnOff';
  if (input.kind === 'flow.publish') return 'bots.advisor.publish';
  if (input.kind === 'knowledge.remove') return 'common.delete';
  return 'bots.advisor.apply';
}

function Entry({ label, text }: { label: string; text: string }) {
  return (
    <details className="bot-design-entry">
      <summary className="xs">{label}</summary>
      <div className="bot-design-text">{text}</div>
    </details>
  );
}

function Details({ payload }: { payload: AdvicePayload }) {
  const t = useTranslator();
  const format = useFormat();
  const { input, entry, changes } = payload;
  if (input.kind === 'bot.settings')
    return (
      <ul className="advice-changes">
        {changes.map((change) => {
          const long = LONG_FIELDS.has(change.field);
          return (
            <li key={change.field}>
              <b className="xs">{t(ADVICE_FIELD_KEY[change.field])}</b>
              {long ? (
                <>
                  <div className="bot-design-text advice-new">{settingText(change.field, change.to, t)}</div>
                  {change.from ? <Entry label={t('bots.advisor.before')} text={settingText(change.field, change.from, t)} /> : null}
                </>
              ) : (
                <span className="small">
                  <s className="faint">{settingText(change.field, change.from, t)}</s> → {settingText(change.field, change.to, t)}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    );
  if (input.kind === 'knowledge.save')
    return (
      <>
        <Entry label={t('bots.design.showEntry', { count: format.number(input.content.length) })} text={input.content} />
        {entry ? <Entry label={t('bots.advisor.before')} text={entry.before} /> : null}
      </>
    );
  if (input.kind === 'knowledge.remove') return entry ? <Entry label={t('bots.design.showEntry', { count: format.number(entry.before.length) })} text={entry.before} /> : null;
  if (input.kind === 'flow.create' || input.kind === 'flow.change' || input.kind === 'bot.create') return <Entry label={t('bots.advisor.brief')} text={input.brief} />;
  if (input.kind === 'task' && input.text)
    return (
      <div className="small">
        <Markdown text={input.text} />
      </div>
    );
  return null;
}

export function AdviceCard({ step, withBot, hold = null, onChange, onReview }: { step: AdviceStepView; withBot: boolean; hold?: ((payload: AdvicePayload) => MessageKey | null) | null; onChange: (step: AdviceStepView) => void; onReview: (step: AdviceStepView) => void }) {
  const t = useTranslator();
  const format = useFormat();
  const allowed = useAllowed();
  const [busy, start] = useTransition();
  const { payload, status } = step;
  const { input, bot } = payload;
  const needs = NEEDS[input.kind];
  const may = !needs || allowed(needs);
  const waiting = status === 'open' || status === 'failed';
  const held = waiting ? (hold?.(payload) ?? null) : null;

  const run = (work: () => Promise<{ step: AdviceStepView } | { error: string }>) =>
    start(async () => {
      try {
        const result = await work();
        onChange('error' in result ? { ...step, status: 'failed', error: result.error } : result.step);
      } catch (error) {
        onChange({ ...step, status: 'failed', error: describeError(error) });
      }
    });
  const decide = (next: 'open' | 'done' | 'dismissed') => run(() => decideAdviceStepAction(step.id, next));

  const place = input.kind === 'task' ? placeHref(input.place, bot?.id ?? null) : null;
  const actions: ReactNode[] = [];
  if (waiting && !may) actions.push(<span key="may" className="faint xs">{t('bots.advisor.notAllowed')}</span>);
  if (waiting && may && held) actions.push(<span key="held" className="faint xs">{t(held)}</span>);
  if (waiting && may && !held) {
    if (input.kind === 'task') {
      if (place)
        actions.push(
          <Link key="open" href={place} className="btn btn-sm btn-primary">
            {t('bots.advisor.openPlace')}
          </Link>,
        );
      actions.push(
        <button key="done" type="button" className={cn('btn btn-sm', !place && 'btn-primary')} disabled={busy} onClick={() => decide('done')}>
          {t('bots.advisor.taskDone')}
        </button>,
      );
    } else if (input.kind === 'bot.create')
      actions.push(
        <Link key="create" href={`/bots/new?advice=${step.id}`} className="btn btn-sm btn-primary">
          {t('bots.advisor.prepareBot')}
        </Link>,
      );
    else if (input.kind === 'flow.create' || input.kind === 'flow.change')
      actions.push(
        <button key="review" type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => onReview(step)}>
          <Icon name={step.prepared ? 'eye' : 'assistant'} size={14} />
          {t(step.prepared ? 'bots.advisor.review' : 'bots.advisor.prepare')}
        </button>,
      );
    else
      actions.push(
        <button key="apply" type="button" className={cn('btn btn-sm', input.kind === 'knowledge.remove' ? 'btn-danger' : 'btn-primary')} disabled={busy} onClick={() => run(() => applyAdviceStepAction(step.id))}>
          {busy ? <Icon name="refresh" size={14} className="spin" /> : null}
          {t(status === 'failed' ? 'bots.advisor.retry' : applyKey(payload))}
        </button>,
      );
  }
  if (waiting)
    actions.push(
      <button key="dismiss" type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => decide('dismissed')}>
        {t('bots.advisor.dismiss')}
      </button>,
    );
  if (!step.replaced && (status === 'dismissed' || (status === 'done' && input.kind === 'task')))
    actions.push(
      <button key="reopen" type="button" className="link-button small" disabled={busy} onClick={() => decide('open')}>
        {t('bots.advisor.reopen')}
      </button>,
    );

  return (
    <div className={cn('action-card advice-card', !waiting && 'is-settled')} data-step={step.id}>
      <div className="action-head">
        <Icon name={ICON[input.kind]} size={15} />
        <span className="advice-title">{titleOf(payload, t)}</span>
        {withBot && bot && input.kind !== 'bot.settings' && input.kind !== 'bot.switch' ? <Chip>{bot.name}</Chip> : null}
        {status === 'open' ? null : <Chip tone={TONE[status]}>{t(step.replaced ? 'bots.advisor.status.replaced' : `bots.advisor.status.${status}`)}</Chip>}
        {step.decidedAt && status !== 'failed' ? <span className="faint xs">{t('bots.advisor.ago', { ago: format.ago(step.decidedAt) })}</span> : null}
      </div>
      {input.reason ? (
        <p className="small muted advice-reason">
          <InlineMarkdown text={input.reason} />
        </p>
      ) : null}
      <Details payload={payload} />
      {step.error && status === 'failed' ? <div className="notice crit small">{shownError(step.error, t)}</div> : null}
      {step.made.length ? (
        <div className="row wrap small">
          {step.made.map((made) => (
            <Link key={made.id} href={input.kind === 'bot.create' ? `/bots/${made.id}` : `/bots/${bot?.id}/flows/${made.id}`}>
              {t('bots.advisor.openMade', { name: made.name })}
            </Link>
          ))}
        </div>
      ) : null}
      {actions.length ? <div className="row wrap">{actions}</div> : null}
    </div>
  );
}
