'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import type { RunStatus } from '@/core/botflow/engine';
import { RUN_STATUSES } from '@/core/botflow/engine';
import { csvOf } from '@/core/format/csv';
import type { FlowRunView } from '@/services/bots/flows';
import { useTranslator } from '@/shared/i18n/provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { hasKey } from '@/shared/i18n/translate';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import { usePaged } from '@/shared/lib/use-paged';
import { Icon } from '@/shared/ui/icons';
import { LoadMore } from '@/shared/ui/interactive';
import { Chip, Empty, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { flowRunsAction } from '../flow-actions';
import { failureText } from './bits';

export const RUN_TONE: Record<RunStatus, 'ok' | 'info' | 'warn' | 'crit' | 'muted' | 'accent'> = { active: 'accent', done: 'ok', stopped: 'muted', expired: 'warn', handoff: 'info', failed: 'crit', replaced: 'muted' };

const EXPORT_MAX = 1000;

export function download(name: string, content: string, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function fileName(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/ı/g, 'i')
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'flow'
  );
}

export function FlowRuns({ botId, flowId, name, first }: { botId: string; flowId: string; name: string; first: { items: FlowRunView[]; next: string | null } }) {
  const t = useTranslator();
  const [status, setStatus] = useState<RunStatus | ''>('');
  const [page, setPage] = useState(first);
  const [exporting, startExport] = useTransition();
  const [changing, startChange] = useTransition();
  const [cut, setCut] = useState(false);
  const by = (value: string) => (hasKey(`botflow.run.by.${value}`) ? t(`botflow.run.by.${value}` as MessageKey) : value);
  const pick = (value: RunStatus | '') => {
    setStatus(value);
    startChange(async () => setPage(await flowRunsAction(botId, flowId, { status: value || null })));
  };
  const save = () =>
    startExport(async () => {
      const { items, next } = await flowRunsAction(botId, flowId, { status: status || null, take: EXPORT_MAX });
      const names = [...new Set(items.flatMap((run) => run.values.map((value) => value.name)))].sort();
      const head = [t('botflow.run.person'), t('botflow.run.status'), t('botflow.run.startedBy'), t('botflow.run.startedAt'), t('botflow.run.endedAt'), t('botflow.run.step'), t('botflow.run.marks'), t('botflow.run.error'), ...names];
      const rows = items.map((run) => {
        const values = new Map(run.values.map((value) => [value.name, value.value]));
        return [run.person, t(`botflow.run.is.${run.status}`), by(run.startedBy), new Date(run.startedAt).toISOString(), run.endedAt ? new Date(run.endedAt).toISOString() : '', run.stepName || run.step, run.marks.join(' | '), failureText(t, run.error), ...names.map((value) => values.get(value) ?? '')];
      });
      setCut(next !== null);
      download(`${fileName(name)}.csv`, csvOf([head, ...rows]), 'text/csv;charset=utf-8');
    });
  return (
    <Panel
      title={t('botflow.run.title')}
      icon="activity"
      actions={
        <span className="row wrap">
          <SelectBox className="select bf-run-filter" value={status} aria-label={t('botflow.run.filter')} onChange={(event) => pick(event.target.value as RunStatus | '')}>
            <option value="">{t('botflow.run.all')}</option>
            {RUN_STATUSES.map((value) => (
              <option key={value} value={value}>
                {t(`botflow.run.is.${value}`)}
              </option>
            ))}
          </SelectBox>
          <button type="button" className="btn btn-sm" disabled={exporting || !page.items.length} onClick={save}>
            <Icon name={exporting ? 'refresh' : 'download'} size={14} className={exporting ? 'spin' : undefined} />
            {t('botflow.run.csv')}
          </button>
        </span>
      }
    >
      <div className={cn('stack', changing && 'is-pending')}>
        <p className="small muted">{t('botflow.run.lede')}</p>
        {cut ? <p className="hint">{t('botflow.run.cut', { count: EXPORT_MAX })}</p> : null}
        {page.items.length ? <RunList key={`${status}:${page.items[0]?.id}`} botId={botId} flowId={flowId} status={status} first={page} by={by} /> : <Empty title={t(status ? 'botflow.run.noneFilter' : 'botflow.run.none')} body={t('botflow.run.noneText')} />}
      </div>
    </Panel>
  );
}

function RunList({ botId, flowId, status, first, by }: { botId: string; flowId: string; status: RunStatus | ''; first: { items: FlowRunView[]; next: string | null }; by: (value: string) => string }) {
  const t = useTranslator();
  const format = useFormat();
  const { items, next, loadMore, pending, error } = usePaged(first, (cursor) => flowRunsAction(botId, flowId, { cursor, status: status || null }));
  return (
    <>
      <ul className="bf-runs">
        {items.map((run) => (
          <li key={run.id}>
            <div className="bf-run-head">
              <Link href={`/bots/${botId}/conversations/${run.conversationId}`}>{run.person || t('botflow.run.nobody')}</Link>
              <Chip tone={RUN_TONE[run.status]}>{t(`botflow.run.is.${run.status}`)}</Chip>
              <span className="faint xs">{t('botflow.run.when', { by: by(run.startedBy), ago: format.ago(run.startedAt) })}</span>
            </div>
            <p className="small muted">
              {t(run.status === 'active' ? 'botflow.run.waitsAt' : 'botflow.run.endedAtStep', { step: run.stepName || run.step || '—', count: run.steps })}
              {run.endedAt ? ` · ${format.duration(Math.max(0, (run.endedAt - run.startedAt) / 1000))}` : ''}
            </p>
            {run.error ? <p className="error-text small">{failureText(t, run.error)}</p> : null}
            {run.marks.length ? (
              <span className="row wrap">
                {run.marks.map((mark) => (
                  <Chip key={mark} tone="ok">
                    {mark}
                  </Chip>
                ))}
              </span>
            ) : null}
            {run.values.length ? (
              <dl className="bf-values">
                {run.values.map((item) => (
                  <div key={item.name}>
                    <dt>{item.name}</dt>
                    <dd>{item.value}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
          </li>
        ))}
      </ul>
      <LoadMore shown={items.length} next={next} pending={pending} error={error} onMore={loadMore} />
    </>
  );
}
