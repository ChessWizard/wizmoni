'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LogEntry, LogLevel, LogLevelFilter, LogPage } from '@/core/logs/query';
import { LOG_LEVEL_FILTERS, LOG_WINDOWS, logQueryParams, originNames } from '@/core/logs/query';
import { gapOf } from '@/features/resources/components/collect-error';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { showAddress } from '@/shared/lib/address-bar';
import { withBasePath } from '@/shared/lib/base-path';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { CopyButton } from '@/shared/ui/interactive';
import { Chip, Empty, Notice, PageHead, Panel, Trail } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';

/**
 * The Logs Explorer of one resource: lines from wherever it runs, narrowed by time, level,
 * words and source (a pod, a container, a cluster member), newest first, with how they spread
 * over the window. The URL carries the query, so the assistant and findings can open the exact
 * minutes they talk about; Cloud Logging hosts also get the same query in Google's console.
 */
export interface LogsInitial {
  window: number | null;
  from: string | null;
  to: string | null;
  level: LogLevelFilter;
  text: string;
  source: string;
  limit: number;
}

const LEVEL_TONE: Record<LogLevel, 'crit' | 'warn' | 'info' | 'muted'> = { error: 'crit', warn: 'warn', info: 'info', debug: 'muted' };
const LIMITS = [100, 200, 500, 1000];
const CONSOLES: Record<string, MessageKey> = { cloudwatch: 'console.cloudwatch', log_analytics: 'console.azure' };

function noteText(t: ReturnType<typeof useTranslator>, error: string): string {
  const gap = gapOf(error);
  if (gap) return t(`remote.card.${gap}`);
  return /^logs\.[a-zA-Z.]+$/.test(error) ? t(error as MessageKey) : error;
}

function toLocalInput(at: number): string {
  const date = new Date(at - new Date(at).getTimezoneOffset() * 60_000);
  return date.toISOString().slice(0, 16);
}

/** A time field's first value: the link's time, or now minus an offset when the link has none. */
function initialInput(value: string | null, offsetMs: number): string {
  return toLocalInput(value ? Date.parse(value) : Date.now() - offsetMs);
}

function Histogram({ entries, from, to }: { entries: LogEntry[]; from: number; to: number }) {
  const t = useTranslator();
  const format = useFormat();
  const buckets = 48;
  const span = Math.max(1, to - from);
  const counts = Array.from({ length: buckets }, () => ({ error: 0, warn: 0, other: 0 }));
  for (const entry of entries) {
    const index = Math.min(buckets - 1, Math.max(0, Math.floor(((entry.at - from) / span) * buckets)));
    const bucket = counts[index];
    if (entry.level === 'error') bucket.error += 1;
    else if (entry.level === 'warn') bucket.warn += 1;
    else bucket.other += 1;
  }
  const top = Math.max(1, ...counts.map((bucket) => bucket.error + bucket.warn + bucket.other));
  return (
    <div className="logs-histogram" role="img" aria-label={t('logs.histogram')}>
      {counts.map((bucket, index) => {
        const total = bucket.error + bucket.warn + bucket.other;
        const start = from + (span / buckets) * index;
        return (
          <div key={index} className="logs-bar" title={`${format.dateTime(start)} · ${total}`}>
            <span style={{ height: `${(bucket.other / top) * 100}%` }} className="logs-bar-other" />
            <span style={{ height: `${(bucket.warn / top) * 100}%` }} className="logs-bar-warn" />
            <span style={{ height: `${(bucket.error / top) * 100}%` }} className="logs-bar-error" />
          </div>
        );
      })}
    </div>
  );
}

function Line({ entry }: { entry: LogEntry }) {
  const t = useTranslator();
  const format = useFormat();
  const [open, setOpen] = useState(false);
  const fields = entry.fields ? Object.fromEntries(Object.entries(entry.fields).filter(([, value]) => value !== undefined && value !== null)) : null;
  return (
    <div className={cn('log-line', `level-${entry.level}`, open && 'open')}>
      <button type="button" className="log-line-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="log-time num xs">{format.dateTime(entry.at)}</span>
        <Chip tone={LEVEL_TONE[entry.level]}>{t(`logs.level.${entry.level}` as MessageKey)}</Chip>
        <span className="log-source mono xs" title={entry.source}>
          {entry.source}
        </span>
        <span className="log-text mono xs">{entry.text}</span>
      </button>
      {open ? (
        <div className="log-detail stack">
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <CopyButton text={entry.text} />
          </div>
          <pre className="code explorer-pre">{entry.text}</pre>
          {fields && Object.keys(fields).length ? <pre className="code explorer-pre">{JSON.stringify(fields, null, 2)}</pre> : null}
        </div>
      ) : null}
    </div>
  );
}

export function LogsScreen({ resource, slug, initial }: { resource: { id: string; name: string }; slug: string; initial: LogsInitial }) {
  const t = useTranslator();
  const format = useFormat();
  const [windowMinutes, setWindowMinutes] = useState<number | null>(initial.window ?? (initial.from ? null : 60));
  const [from, setFrom] = useState<string>(() => initialInput(initial.from, 3_600_000));
  const [to, setTo] = useState<string>(() => initialInput(initial.to, 0));
  const [level, setLevel] = useState<LogLevelFilter>(initial.level);
  const [text, setText] = useState(initial.text);
  const [source, setSource] = useState(initial.source);
  const [limit, setLimit] = useState(initial.limit);
  const [live, setLive] = useState(false);
  const [page, setPage] = useState<LogPage | null>(null);
  const [range, setRange] = useState<{ from: number; to: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const started = useRef(false);

  const load = useCallback(async () => {
    const now = Date.now();
    const span = windowMinutes ? { from: now - windowMinutes * 60_000, to: now } : { from: new Date(from).getTime(), to: new Date(to).getTime() };
    const params = logQueryParams({ ...span, level, text, source, limit });
    const shareable = logQueryParams(windowMinutes ? { window: windowMinutes, level, text, source, limit } : { ...span, level, text, source, limit });
    showAddress(`/p/${slug}/resources/${resource.id}/logs?${shareable.toString()}`);
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(withBasePath(`/api/resources/${resource.id}/logs?${params.toString()}`));
      if (!response.ok) throw new Error(response.status === 401 ? t('logs.error.permission') : `${response.status}`);
      setPage((await response.json()) as LogPage);
      setRange(span);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setLoading(false);
    }
  }, [windowMinutes, from, to, level, text, source, limit, resource.id, slug, t]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void load();
  }, [load]);

  useEffect(() => {
    if (!live || !windowMinutes) return;
    const timer = setInterval(() => void load(), 10_000);
    return () => clearInterval(timer);
  }, [live, windowMinutes, load]);

  const counts = useMemo(() => {
    const out: Record<LogLevel, number> = { error: 0, warn: 0, info: 0, debug: 0 };
    for (const entry of page?.entries ?? []) out[entry.level] += 1;
    return out;
  }, [page]);

  return (
    <div className="page">
      <PageHead eyebrow={<Trail steps={[{ label: t('nav.resources'), href: `/p/${slug}/resources` }]} />} title={resource.name} lede={t('logs.lede')} />
      <Panel title={t('logs.query')} icon="search">
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            void load();
          }}
        >
          <div className="logs-controls">
            <div className="field">
              <label htmlFor="logs-window">{t('logs.window')}</label>
              <SelectBox id="logs-window" className="select" value={windowMinutes ?? 'custom'} onChange={(event) => setWindowMinutes(event.target.value === 'custom' ? null : Number(event.target.value))}>
                {LOG_WINDOWS.map((minutes) => (
                  <option key={minutes} value={minutes}>
                    {t('logs.last', { duration: format.duration(minutes * 60) })}
                  </option>
                ))}
                <option value="custom">{t('logs.custom')}</option>
              </SelectBox>
            </div>
            {windowMinutes === null ? (
              <>
                <div className="field">
                  <label htmlFor="logs-from">{t('logs.from')}</label>
                  <input id="logs-from" className="input" type="datetime-local" value={from} onChange={(event) => setFrom(event.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="logs-to">{t('logs.to')}</label>
                  <input id="logs-to" className="input" type="datetime-local" value={to} onChange={(event) => setTo(event.target.value)} />
                </div>
              </>
            ) : null}
            <div className="field">
              <label htmlFor="logs-level">{t('logs.levelLabel')}</label>
              <SelectBox id="logs-level" className="select" value={level} onChange={(event) => setLevel(event.target.value as LogLevelFilter)}>
                {LOG_LEVEL_FILTERS.map((value) => (
                  <option key={value} value={value}>
                    {t(`logs.filter.${value}` as MessageKey)}
                  </option>
                ))}
              </SelectBox>
            </div>
            <div className="field">
              <label htmlFor="logs-source">{t('logs.source')}</label>
              <SelectBox id="logs-source" className="select" value={source} onChange={(event) => setSource(event.target.value)}>
                <option value="">{t('logs.allSources')}</option>
                {[...new Set([...(page?.sources ?? []), ...(source ? [source] : [])])].map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </SelectBox>
            </div>
            <div className="field">
              <label htmlFor="logs-limit">{t('logs.limit')}</label>
              <SelectBox id="logs-limit" className="select" value={limit} onChange={(event) => setLimit(Number(event.target.value))}>
                {LIMITS.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </SelectBox>
            </div>
            <div className="field logs-text">
              <label htmlFor="logs-text">{t('logs.text')}</label>
              <input id="logs-text" className="input mono" value={text} onChange={(event) => setText(event.target.value)} placeholder={t('logs.textPlaceholder')} />
            </div>
          </div>
          <div className="row wrap">
            <button type="submit" className="btn btn-primary" disabled={loading}>
              <Icon name={loading ? 'refresh' : 'search'} size={14} className={loading ? 'spin' : undefined} />
              {t('logs.run')}
            </button>
            {windowMinutes ? (
              <label className="check">
                <input type="checkbox" checked={live} onChange={(event) => setLive(event.target.checked)} />
                {t('logs.live')}
              </label>
            ) : null}
            {page?.consoleUrl ? (
              <a className="btn btn-ghost" href={page.consoleUrl} target="_blank" rel="noreferrer">
                <Icon name="external" size={14} />
                {t(CONSOLES[page.origin] ?? 'console.logs')}
              </a>
            ) : null}
          </div>
        </form>
      </Panel>
      {error ? <Notice tone="crit">{error}</Notice> : null}
      {page ? (
        <Panel
          title={t('logs.results', { count: page.entries.length })}
          icon="logs"
          actions={
            <span className="row wrap">
              {(['error', 'warn', 'info', 'debug'] as LogLevel[]).map((value) => (counts[value] ? <Chip key={value} tone={LEVEL_TONE[value]}>{`${t(`logs.level.${value}` as MessageKey)} ${counts[value]}`}</Chip> : null))}
              {page.origin ? <span className="faint xs">{t('logs.origin', { origin: originNames(page.origin) })}</span> : null}
            </span>
          }
        >
          <div className="stack">
            {page.notes.map((note) => (
              <Notice key={`${note.source}-${note.error}`} tone="warn">
                {note.source}: {noteText(t, note.error)}
              </Notice>
            ))}
            {page.truncated ? <Notice>{t('logs.truncated', { limit })}</Notice> : null}
            {range && page.entries.length ? <Histogram entries={page.entries} from={range.from} to={range.to} /> : null}
            {page.entries.length ? (
              <div className="log-list">
                {page.entries.map((entry, index) => (
                  <Line key={`${entry.at}-${index}`} entry={entry} />
                ))}
              </div>
            ) : (
              <Empty title={t('logs.empty.title')} body={t('logs.empty.body')} />
            )}
          </div>
        </Panel>
      ) : null}
    </div>
  );
}
