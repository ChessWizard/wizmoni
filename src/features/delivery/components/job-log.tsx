'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import useSWR from 'swr';
import type { LogSection } from '@/core/delivery/logs';
import { isActive } from '@/core/delivery/model';
import type { JobLogView } from '@/services/delivery/logs';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { Notice } from '@/shared/ui/primitives';
import { jobLogAction } from '../actions';
import { StateChip, useErrorText } from './delivery-parts';
import { LogSkeleton } from '@/shared/ui/skeleton';

const POLL_MS = 5000;

function sectionKey(section: LogSection, index: number): string {
  return section.step === null ? `setup-${index}` : `step-${section.step}`;
}

function shouldOpen(section: LogSection, last: boolean, running: boolean): boolean {
  if (section.state === 'failure' || section.state === 'cancelled') return true;
  if (section.errors > 0) return true;
  return running ? section.state === 'running' || last : false;
}

async function fetchLog(projectId: string, runId: string, jobId: number): Promise<JobLogView> {
  const result = await jobLogAction(projectId, runId, jobId).catch(() => ({ error: 'delivery.error.upstream' }));
  if ('error' in result) throw new Error(result.error);
  return result;
}

export function JobLog({ project, runId, jobId, jobState }: { project: { id: string }; runId: string; jobId: number; jobState: string }) {
  const t = useTranslator();
  const errorText = useErrorText();
  const [query, setQuery] = useState('');
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [follow, setFollow] = useState(true);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const box = useRef<HTMLDivElement>(null);
  const initiallyRunning = jobState === 'running' || jobState === 'queued' || jobState === 'waiting';
  const { data, error: failed, isValidating, mutate } = useSWR(['delivery-job-log', project.id, runId, jobId], () => fetchLog(project.id, runId, jobId), {
    revalidateOnFocus: false,
    refreshInterval: (latest) => ((latest ? isActive(latest.state) : initiallyRunning) ? POLL_MS : 0),
  });
  const view = data ?? null;
  const error = failed ? (failed instanceof Error ? failed.message : 'delivery.error.upstream') : null;
  const loading = isValidating;
  const running = view ? isActive(view.state) : initiallyRunning;
  const load = () => void mutate();

  useEffect(() => {
    if (!follow || !running || !box.current) return;
    box.current.scrollTop = box.current.scrollHeight;
  }, [view, follow, running]);

  const sections = useMemo(() => view?.log?.sections ?? [], [view]);
  const needle = query.trim().toLowerCase();
  const filtered = useMemo(
    () =>
      sections.map((section) => ({
        section,
        lines: section.lines.filter((line) => (!onlyProblems || line.kind === 'error' || line.kind === 'warning') && (!needle || line.text.toLowerCase().includes(needle))),
      })),
    [sections, needle, onlyProblems],
  );
  const matches = needle || onlyProblems ? filtered.reduce((sum, item) => sum + item.lines.length, 0) : null;

  return (
    <div className="job-log-box">
      <div className="row wrap job-log-bar">
        {view?.log ? (
          <span className="xs muted">
            {t('delivery.log.counts', { lines: view.log.lines, errors: view.log.errors, warnings: view.log.warnings })}
          </span>
        ) : null}
        {running ? (
          <span className="row xs" style={{ gap: 4 }}>
            <span className="live-dot" aria-hidden />
            {t('delivery.log.live')}
          </span>
        ) : null}
        <span style={{ flex: 1 }} />
        <input className="input input-sm" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('delivery.log.search')} aria-label={t('delivery.log.search')} style={{ maxWidth: 220 }} />
        <label className="row xs" style={{ gap: 4 }}>
          <input type="checkbox" checked={onlyProblems} onChange={(event) => setOnlyProblems(event.target.checked)} />
          {t('delivery.log.onlyProblems')}
        </label>
        {running ? (
          <label className="row xs" style={{ gap: 4 }}>
            <input type="checkbox" checked={follow} onChange={(event) => setFollow(event.target.checked)} />
            {t('delivery.log.follow')}
          </label>
        ) : null}
        <button type="button" className="btn btn-sm btn-ghost" disabled={loading} onClick={load} title={t('delivery.log.reload')} aria-label={t('delivery.log.reload')}>
          <Icon name="refresh" size={13} className={loading ? 'spin' : undefined} />
        </button>
        {view?.url ? (
          <a className="xs" href={view.url} target="_blank" rel="noreferrer">
            {view.provider === 'github' ? t('delivery.log.onGitHub') : t(`delivery.provider.${view.provider}.open`)}
          </a>
        ) : null}
      </div>
      {error ? <Notice tone="warn">{errorText(error)}</Notice> : null}
      {!view && !error ? <LogSkeleton lines={14} /> : null}
      {view && view.available === 'pending' ? <Notice>{view.provider === 'github' ? t(running ? 'delivery.log.pendingRunning' : 'delivery.log.pending') : t(running ? 'delivery.provider.log.pendingRunning' : 'delivery.provider.log.pending')}</Notice> : null}
      {view && view.available === 'gone' ? <Notice tone="warn">{view.provider === 'github' ? t('delivery.log.gone') : t('delivery.provider.log.gone')}</Notice> : null}
      {view?.truncated ? <div className="xs faint">{t('delivery.log.truncated')}</div> : null}
      {matches !== null ? <div className="xs muted">{t('delivery.log.matches', { count: matches })}</div> : null}
      {view?.log ? (
        <div className="job-log" ref={box}>
          {filtered.map(({ section, lines }, index) => {
            const key = sectionKey(section, index);
            const expanded = open[key] ?? (needle || onlyProblems ? lines.length > 0 : shouldOpen(section, index === filtered.length - 1, running));
            if ((needle || onlyProblems) && !lines.length) return null;
            return (
              <section key={key} className={`job-log-section${section.errors ? ' has-errors' : ''}`}>
                <button type="button" className="job-log-head" onClick={() => setOpen((current) => ({ ...current, [key]: !expanded }))} aria-expanded={expanded}>
                  <Icon name={expanded ? 'down' : 'chevron'} size={13} />
                  {section.state ? <StateChip state={section.state} /> : null}
                  <span className="job-log-name">{section.name || t('delivery.log.setup')}</span>
                  <span className="xs faint">{t('delivery.log.lines', { count: section.lines.length + section.hidden })}</span>
                  {section.errors ? <span className="xs job-log-errors">{t('delivery.log.errorCount', { count: section.errors })}</span> : null}
                  {section.warnings ? <span className="xs job-log-warnings">{t('delivery.log.warningCount', { count: section.warnings })}</span> : null}
                </button>
                {expanded ? (
                  <div className="job-log-lines">
                    {section.hidden ? <div className="job-log-line kind-hidden">{t('delivery.log.hidden', { count: section.hidden })}</div> : null}
                    {lines.map((line) => (
                      <div key={line.n} className={`job-log-line kind-${line.kind}`}>
                        <span className="job-log-num">{line.n}</span>
                        <span className="job-log-text">{line.text || ' '}</span>
                      </div>
                    ))}
                  </div>
                ) : null}
              </section>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
