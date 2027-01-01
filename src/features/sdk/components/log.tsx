'use client';

import { useMemo, useState } from 'react';
import { SDK_PACKAGE } from '@/core/sdk/versions';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { downloadText } from '@/shared/lib/download';
import { useFormat } from '@/shared/lib/format';
import { DownloadMenu } from '@/shared/ui/download-menu';
import { Icon } from '@/shared/ui/icons';
import { Segmented } from '@/shared/ui/interactive';
import { CodeText } from '@/shared/ui/rich/code-block';
import type { LogRow } from '../lib/session';

type Shown = 'all' | 'event' | 'request';

export const jsonOf = (value: unknown): string => JSON.stringify(value, null, 2) ?? '';

export function Json({ value }: { value: unknown }) {
  return (
    <pre className="sdk-json" tabIndex={0}>
      <CodeText code={typeof value === 'string' ? value : jsonOf(value)} lang={typeof value === 'string' ? '' : 'json'} />
    </pre>
  );
}

function Row({ row }: { row: LogRow }) {
  const t = useTranslator();
  const format = useFormat();
  const time = <time className="mono faint">{format.time(row.at)}</time>;
  if (row.kind === 'link')
    return (
      <li className="sdk-log-row is-flat">
        {time}
        <Icon name="link" size={13} />
        <span className="grow break">{t('sdk.log.link', { href: row.href })}</span>
        <a href={row.href} target="_blank" rel="noopener noreferrer" className="btn btn-sm btn-ghost">
          <Icon name="external" size={13} />
          {t('sdk.log.open')}
        </a>
      </li>
    );
  if (row.kind === 'problem')
    return (
      <li className="sdk-log-row is-flat is-bad">
        {time}
        <Icon name="alert" size={13} />
        <span className="grow break">{row.message}</span>
      </li>
    );
  if (row.kind === 'event')
    return (
      <li>
        <details className="sdk-log-row">
          <summary>
            {time}
            <Icon name="zap" size={13} />
            <code>{row.name}</code>
          </summary>
          {row.detail === null || row.detail === undefined ? <span className="xs faint sdk-log-none">{t('sdk.log.noDetail')}</span> : <Json value={row.detail} />}
        </details>
      </li>
    );
  const { request, status, ms, answer } = row;
  const isBad = status === null || (typeof status === 'number' && status >= 400);
  return (
    <li>
      <details className={cn('sdk-log-row', isBad && 'is-bad')}>
        <summary>
          {time}
          <Icon name="send" size={13} />
          <code className="grow trunc">
            <b>{request.method}</b> {request.path}
          </code>
          <span className="mono xs">{status === undefined ? '…' : status === null ? t('sdk.log.lost') : status}</span>
          {ms === null ? null : <span className="mono xs faint">{format.duration(ms / 1000)}</span>}
        </summary>
        {request.body === null || request.body === undefined ? null : (
          <>
            <span className="xs faint">{t('sdk.log.sent')}</span>
            <Json value={request.body} />
          </>
        )}
        {answer === undefined ? null : (
          <>
            <span className="xs faint">{t('sdk.log.got')}</span>
            <Json value={answer} />
          </>
        )}
      </details>
    </li>
  );
}

/** Everything the chat told the page and asked of the API, the newest first. */
export function LabLog({ log, onClear }: { log: readonly LogRow[]; onClear: () => void }) {
  const t = useTranslator();
  const [shown, setShown] = useState<Shown>('all');
  const rows = useMemo(() => log.filter((row) => shown === 'all' || row.kind === shown || (shown === 'event' && row.kind !== 'request')).reverse(), [log, shown]);
  return (
    <section className="sdk-log" aria-label={t('sdk.log.title')}>
      <header>
        <Segmented<Shown> value={shown} onChange={setShown} options={(['all', 'event', 'request'] as const).map((value) => ({ value, label: t(`sdk.log.${value}`) }))} />
        <span className="row">
          <DownloadMenu look="icon" title={t('sdk.log.download')} choices={log.length ? [{ key: 'json', label: t('sdk.log.download'), get: () => downloadText(`${SDK_PACKAGE.split('/')[1]}-log.json`, jsonOf(log), 'application/json') }] : []} />
          <button type="button" className="icon-btn" disabled={!log.length} title={t('sdk.log.clear')} aria-label={t('sdk.log.clear')} onClick={onClear}>
            <Icon name="trash" size={14} />
          </button>
        </span>
      </header>
      {rows.length ? (
        <ol className="sdk-log-rows">
          {rows.map((row) => (
            <Row key={row.id} row={row} />
          ))}
        </ol>
      ) : (
        <p className="small muted sdk-log-empty">{t('sdk.log.empty')}</p>
      )}
    </section>
  );
}
