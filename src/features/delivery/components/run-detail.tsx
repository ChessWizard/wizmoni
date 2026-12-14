'use client';

import { useCallback, useEffect, useState, useTransition } from 'react';
import { isActive } from '@/core/delivery/model';
import type { RunDetail } from '@/services/delivery/pipelines';
import { translateDynamic } from '@/shared/i18n/translate';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, Modal } from '@/shared/ui/interactive';
import { Chip, Kv, Notice } from '@/shared/ui/primitives';
import { cancelAction, rerunAction, reviewAction, runDetailAction } from '../actions';
import { CommitRef, StateChip, commitUrl, useErrorText } from './delivery-parts';
import { JobLog } from './job-log';
import { RunDiagnosis } from './run-diagnosis';
import { InlineSkeleton, TableSkeleton } from '@/shared/ui/skeleton';

function clock(): number {
  return Date.now();
}

function Approvals({ project, detail, canOperate, onDone }: { project: { id: string }; detail: RunDetail; canOperate: boolean; onDone: () => void }) {
  const t = useTranslator();
  const errorText = useErrorText();
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const approvable = detail.pending.filter((item) => item.canApprove);
  const decide = (decision: 'approved' | 'rejected') =>
    start(async () => {
      setError(null);
      const result = await reviewAction(project.id, { runId: detail.run.id, decision, environments: approvable.map((item) => item.id), comment });
      if ('error' in result) setError(result.error);
      else {
        setMessage(t(decision === 'approved' ? 'delivery.review.approvedDone' : 'delivery.review.rejectedDone', { environments: result.environments.join(', ') }));
        onDone();
      }
    });
  return (
    <section className="delivery-approval">
      <h4 className="row" style={{ gap: 6 }}>
        <Icon name="lock" size={15} />
        {t('delivery.review.title')}
      </h4>
      <ul className="delivery-envs">
        {detail.pending.map((item) => (
          <li key={item.id} className="row wrap" style={{ gap: 8 }}>
            <b>{item.name}</b>
            {item.canApprove ? <Chip tone="ok">{t('delivery.review.canApprove')}</Chip> : <Chip tone="warn">{t('delivery.review.cannotApprove')}</Chip>}
            {item.reviewers.length ? <span className="xs muted">{t('delivery.review.reviewers', { names: item.reviewers.join(', ') })}</span> : null}
            {item.waitTimerMin ? <span className="xs muted">{t('delivery.review.timer', { minutes: item.waitTimerMin })}</span> : null}
          </li>
        ))}
      </ul>
      {message ? <Notice tone="ok">{message}</Notice> : null}
      {canOperate && approvable.length && !message ? (
        <div className="form">
          <textarea className="input" rows={2} value={comment} onChange={(event) => setComment(event.target.value)} maxLength={1000} placeholder={t('delivery.review.comment')} aria-label={t('delivery.review.comment')} />
          <div className="row wrap">
            <button type="button" className="btn btn-primary" disabled={pending} onClick={() => decide('approved')}>
              <Icon name="check" size={14} />
              {t('delivery.review.approve')}
            </button>
            <button type="button" className="btn btn-danger" disabled={pending} onClick={() => decide('rejected')}>
              <Icon name="x" size={14} />
              {t('delivery.review.reject')}
            </button>
            <span className="xs faint">{t('delivery.review.signed')}</span>
          </div>
        </div>
      ) : null}
      {!approvable.length ? <p className="small muted">{t('delivery.review.notReviewer')}</p> : null}
      {error ? <div className="error-text small">{errorText(error)}</div> : null}
    </section>
  );
}

export function RunDetailDialog({ project, runId, canOperate, onClose, onChanged }: { project: { id: string; slug: string }; runId: string; canOperate: boolean; onClose: () => void; onChanged: () => void }) {
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  const errorText = useErrorText();
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, startLoading] = useTransition();
  const [open, setOpen] = useState<Record<number, boolean>>({});
  const [logs, setLogs] = useState<Record<number, boolean>>({});
  const [now, setNow] = useState(clock);

  const load = useCallback(
    () =>
      startLoading(async () => {
        try {
          const result = await runDetailAction(project.id, runId);
          if ('error' in result) setError(result.error);
          else {
            setError(null);
            setDetail(result);
          }
        } catch {
          setError('delivery.error.run');
        }
      }),
    [project.id, runId],
  );

  useEffect(() => {
    load();
  }, [load]);

  const active = detail ? isActive(detail.run.state) : false;
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(load, 4_000);
    const tick = window.setInterval(() => setNow(clock()), 1_000);
    return () => {
      window.clearInterval(timer);
      window.clearInterval(tick);
    };
  }, [active, load]);
  const elapsed = (startedAt: number | null, durationMs: number | null, state: string) => {
    if (durationMs !== null) return format.duration(durationMs / 1000);
    if (startedAt !== null && (state === 'running' || state === 'waiting')) return format.duration(Math.max(0, now - startedAt) / 1000);
    return '';
  };

  const changed = () => {
    onChanged();
    load();
  };

  const run = detail?.run ?? null;
  const commit = run ? commitUrl(run.repository.url, run.sha) : null;

  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      title={run ? t('delivery.run.title', { workflow: run.workflow, number: run.number }) : t('delivery.run.loading')}
      footer={
        <div className="row wrap" style={{ justifyContent: 'space-between', width: '100%' }}>
          <div className="row wrap">
            {run && canOperate && active ? (
              <ConfirmButton small variant="danger" icon="stop" label={t('delivery.run.cancel')} title={t('delivery.run.cancelTitle')} body={t('delivery.run.cancelBody', { workflow: run.workflow, number: run.number })} confirmLabel={t('delivery.run.cancel')} onConfirm={async () => {
                const result = await cancelAction(project.id, run.id);
                if ('error' in result) throw new Error(errorText(result.error));
                changed();
              }} />
            ) : null}
            {run && canOperate && !active && run.state === 'failure' ? (
              <ConfirmButton small icon="refresh" label={t('delivery.run.rerunFailed')} title={t('delivery.run.rerunTitle')} body={t('delivery.run.rerunFailedBody', { workflow: run.workflow, number: run.number })} confirmLabel={t('delivery.run.rerunFailed')} onConfirm={async () => {
                const result = await rerunAction(project.id, run.id, true);
                if ('error' in result) throw new Error(errorText(result.error));
                changed();
              }} />
            ) : null}
            {run && canOperate && !active ? (
              <ConfirmButton small icon="refresh" label={t('delivery.run.rerun')} title={t('delivery.run.rerunTitle')} body={t('delivery.run.rerunBody', { workflow: run.workflow, number: run.number })} confirmLabel={t('delivery.run.rerun')} onConfirm={async () => {
                const result = await rerunAction(project.id, run.id, false);
                if ('error' in result) throw new Error(errorText(result.error));
                changed();
              }} />
            ) : null}
          </div>
          <div className="row">
            <button type="button" className="btn btn-sm btn-ghost" onClick={load} disabled={loading}>
              <Icon name="refresh" size={14} className={loading ? 'spin' : undefined} />
              {t('delivery.run.reload')}
            </button>
            {run?.url ? (
              <a className="btn btn-sm" href={run.url} target="_blank" rel="noreferrer">
                <Icon name="external" size={14} />
                {t('delivery.run.openGitHub')}
              </a>
            ) : null}
          </div>
        </div>
      }
    >
      {error ? <Notice tone="crit">{errorText(error)}</Notice> : null}
      {!run && !error ? (
        <div className="stack">
          <InlineSkeleton lines={2} />
          <TableSkeleton rows={5} columns={3} />
        </div>
      ) : null}
      {run && detail ? (
        <div className="stack-lg">
          <div className="row wrap" style={{ gap: 10 }}>
            <StateChip state={run.state} />
            {run.title ? <b>{run.title}</b> : null}
            {run.attempt > 1 ? <Chip>{t('delivery.run.attempt', { attempt: run.attempt })}</Chip> : null}
            {run.deployed ? <Chip tone="accent">{t('delivery.run.deployed')}</Chip> : null}
          </div>
          <Kv
            items={[
              [t('delivery.field.repository'), run.repository.url ? <a key="repo" href={run.repository.url} target="_blank" rel="noreferrer" className="mono small">{run.repository.fullName}</a> : <span key="repo" className="mono small">{run.repository.fullName}</span>],
              [t('delivery.field.commit'), <CommitRef key="commit" branch={run.branch} sha={run.sha} url={commit} />],
              [t('delivery.field.event'), translateDynamic(locale, `delivery.event.${run.event}`, undefined, run.event)],
              [t('delivery.field.actor'), run.actor ?? '—'],
              [t('delivery.field.started'), run.startedAt ? `${format.dateTime(run.startedAt)} · ${t('delivery.ago', { time: format.ago(run.startedAt) })}` : '—'],
              [t('delivery.field.duration'), run.durationMs === null ? '—' : format.duration(run.durationMs / 1000)],
              [t('delivery.field.targets'), run.targets.length ? run.targets.map((target) => target.name).join(', ') : <span key="none" className="muted">{t('delivery.run.noTargets')}</span>],
              ...(run.pullNumbers.length
                ? [[t('delivery.field.pulls'), <span key="pulls" className="row wrap" style={{ gap: 6 }}>{run.pullNumbers.map((number) => (run.repository.url ? <a key={number} href={`${run.repository.url}/pull/${number}`} target="_blank" rel="noreferrer">#{number}</a> : <span key={number}>#{number}</span>))}</span>] as [string, React.ReactNode]]
                : []),
            ]}
          />
          {run.state === 'waiting' && detail.pending.length ? <Approvals project={project} detail={detail} canOperate={canOperate} onDone={changed} /> : null}
          {run.state === 'waiting' && !detail.pending.length && run.waitingOn.length ? <Notice tone="warn">{t('delivery.run.waitingOn', { environments: run.waitingOn.join(', ') })}</Notice> : null}
          <section>
            <h4 className="row" style={{ gap: 6, marginBottom: 8 }}>
              <Icon name="layers" size={15} />
              {t('delivery.run.jobs', { count: detail.jobs.length })}
            </h4>
            {detail.jobs.length ? (
              <ul className="delivery-jobs">
                {detail.jobs.map((job) => {
                  const expanded = open[job.id] ?? (job.state === 'failure' || job.state === 'running');
                  const showLog = logs[job.id] ?? job.state === 'failure';
                  return (
                    <li key={job.id} className="delivery-job">
                      <button type="button" className="delivery-job-head" onClick={() => setOpen((current) => ({ ...current, [job.id]: !expanded }))} aria-expanded={expanded}>
                        <Icon name={expanded ? 'down' : 'chevron'} size={14} />
                        <StateChip state={job.state} />
                        <span className="delivery-job-name">{job.name}</span>
                        <span className="xs muted">{elapsed(job.startedAt, job.durationMs, job.state)}</span>
                        {job.runner ? <span className="xs faint mono">{job.runner}</span> : null}
                      </button>
                      {expanded ? (
                        <>
                          <ol className="delivery-steps">
                            {job.steps.map((step) => (
                              <li key={step.number} className="row" style={{ gap: 8 }}>
                                <StateChip state={step.state} />
                                <span className="small">{step.name}</span>
                                <span className="xs muted">{elapsed(step.startedAt, step.durationMs, step.state)}</span>
                              </li>
                            ))}
                            <li className="row wrap" style={{ gap: 10 }}>
                              {job.state !== 'queued' && job.state !== 'waiting' ? (
                                <button type="button" className="btn btn-sm" onClick={() => setLogs((current) => ({ ...current, [job.id]: !showLog }))} aria-expanded={showLog}>
                                  <Icon name="logs" size={13} />
                                  {showLog ? t('delivery.log.hide') : t('delivery.log.show')}
                                </button>
                              ) : null}
                              {job.url ? (
                                <a className="xs" href={job.url} target="_blank" rel="noreferrer">
                                  {t('delivery.run.jobLogs')}
                                </a>
                              ) : null}
                            </li>
                          </ol>
                          {showLog && job.state !== 'queued' && job.state !== 'waiting' ? <JobLog project={project} runId={run.id} jobId={job.id} jobState={job.state} /> : null}
                        </>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="small muted">{detail.unavailable ? t('delivery.run.jobsUnavailable') : t('delivery.run.noJobs')}</p>
            )}
          </section>
          {detail.unavailable ? <Notice tone="warn">{errorText(detail.unavailable)}</Notice> : null}
          {!active && (run.state === 'failure' || run.state === 'cancelled' || detail.jobs.some((job) => job.state === 'failure')) ? <RunDiagnosis project={project} runId={run.id} canOperate={canOperate} /> : null}
        </div>
      ) : null}
    </Modal>
  );
}
