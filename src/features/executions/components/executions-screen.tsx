'use client';

import { useRouter } from 'next/navigation';
import { Fragment, useEffect, useState, useTransition } from 'react';
import type { ExecutionRow, ExecutionState, ExecutionTask, ExecutionsView, JobPlatform, JobSchedule, RunOverrides } from '@/core/executions/model';
import { argsFromText, canCancel, checkOverrides, durationSeconds, envFromText, JOB_ABILITIES } from '@/core/executions/model';
import { useAllowed } from '@/features/access/components/access-provider';
import type { LogLine } from '@/services/executions/read';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, Segmented } from '@/shared/ui/interactive';
import { Chip, Empty, Kv, Notice, PageHead, Panel, Trail } from '@/shared/ui/primitives';
import { executionAction, executionLogsAction, executionTasksAction, runJobAction, scheduleAction } from '../actions';
import { TableSkeleton } from '@/shared/ui/skeleton';

type Result = { ok: true } | { error: string };
type Filter = 'all' | 'active' | 'failed';

const STATE_TONE: Record<ExecutionState, 'ok' | 'crit' | 'info' | 'warn' | 'muted'> = {
  succeeded: 'ok',
  failed: 'crit',
  running: 'info',
  pending: 'muted',
  cancelled: 'warn',
};

interface Words {
  lede: MessageKey;
  part: MessageKey;
  retries: MessageKey;
  parts: MessageKey;
  partRetries: MessageKey;
  schedules: MessageKey;
  noSchedule: MessageKey;
  unreadable: MessageKey;
  pause: MessageKey;
  pauseBody: MessageKey;
  resumeBody: MessageKey;
  paused: MessageKey;
  run: MessageKey;
  cancelBody: MessageKey;
  deleteBody: MessageKey;
  empty: MessageKey;
  timeoutHint: MessageKey;
  console: MessageKey;
}

const CLOUD_RUN: Words = {
  lede: 'executions.lede.cloudRun',
  part: 'executions.col.task',
  retries: 'executions.col.retries',
  parts: 'executions.job.tasks',
  partRetries: 'executions.job.retries',
  schedules: 'executions.schedules.aboutScheduler',
  noSchedule: 'executions.schedules.none',
  unreadable: 'executions.schedules.unreadable',
  pause: 'executions.schedules.pause',
  pauseBody: 'executions.schedules.pauseBody',
  resumeBody: 'executions.schedules.resumeBody',
  paused: 'executions.schedules.paused',
  run: 'executions.run.aboutCloudRun',
  cancelBody: 'executions.cancelBody',
  deleteBody: 'executions.deleteBody',
  empty: 'executions.emptyBodyCloudRun',
  timeoutHint: 'executions.run.timeoutHint',
  console: 'executions.logs.console',
};

const WORDS: Record<JobPlatform, Words> = {
  cloud_run: CLOUD_RUN,
  kubernetes: {
    ...CLOUD_RUN,
    lede: 'executions.lede.kubernetes',
    part: 'executions.col.pod',
    retries: 'executions.col.restarts',
    parts: 'executions.job.completions',
    partRetries: 'executions.job.backoff',
    schedules: 'executions.schedules.aboutCron',
    pause: 'executions.schedules.suspend',
    pauseBody: 'executions.schedules.suspendBody',
    resumeBody: 'executions.schedules.resumeCronBody',
    paused: 'executions.schedules.suspended',
    run: 'executions.run.aboutCron',
    cancelBody: 'executions.cancelBodyCron',
    deleteBody: 'executions.deleteBodyCron',
    empty: 'executions.emptyBodyCron',
    timeoutHint: 'executions.run.timeoutHintCron',
  },
  aws_ecs: {
    ...CLOUD_RUN,
    lede: 'executions.lede.awsEcs',
    part: 'executions.col.container',
    parts: 'executions.job.containers',
    schedules: 'executions.schedules.aboutEventBridge',
    noSchedule: 'executions.schedules.noneEventBridge',
    unreadable: 'executions.schedules.unreadableEventBridge',
    pauseBody: 'executions.schedules.pauseBodyEventBridge',
    resumeBody: 'executions.schedules.resumeBodyEventBridge',
    run: 'executions.run.aboutEcs',
    cancelBody: 'executions.cancelBodyEcs',
    empty: 'executions.emptyBodyEcs',
    console: 'executions.logs.cloudConsole',
  },
  azure_job: {
    ...CLOUD_RUN,
    lede: 'executions.lede.azureJob',
    part: 'executions.col.container',
    parts: 'executions.job.replicas',
    schedules: 'executions.schedules.aboutAzure',
    noSchedule: 'executions.schedules.noneAzure',
    run: 'executions.run.aboutAzure',
    cancelBody: 'executions.cancelBodyAzure',
    empty: 'executions.emptyBodyAzure',
    console: 'executions.logs.cloudConsole',
  },
};

function clock(): number {
  return Date.now();
}

function useMessage() {
  const t = useTranslator();
  return (error: string): string => (/^executions\.[a-zA-Z.]+$/.test(error) ? t(error as MessageKey) : error);
}

function useOutcome() {
  const message = useMessage();
  return (result: Result | { ok: true; dryRun: boolean }): void => {
    if ('error' in result) throw new Error(message(result.error));
  };
}

function StateChip({ state }: { state: ExecutionState }) {
  const t = useTranslator();
  return <Chip tone={STATE_TONE[state]}>{t(`executions.state.${state}` as MessageKey)}</Chip>;
}

function LogView({ lines }: { lines: LogLine[] }) {
  const t = useTranslator();
  const format = useFormat();
  if (!lines.length) return <span className="muted xs">{t('executions.logs.empty')}</span>;
  return (
    <pre className="code explorer-pre">
      {lines.map((line) => `${line.at ? format.dateTime(line.at) : ''}${line.source ? `  [${line.source}]` : ''}${line.severity && line.severity !== 'DEFAULT' ? `  ${line.severity}` : ''}  ${line.text}`).join('\n') || ''}
    </pre>
  );
}

function ExecutionDetail({ resourceId, row, platform }: { resourceId: string; row: ExecutionRow; platform: ExecutionsView['platform'] }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const message = useMessage();
  const [tasks, setTasks] = useState<ExecutionTask[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [logs, setLogs] = useState<{ key: string; lines: LogLine[] } | null>(null);
  const [logError, setLogError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const words = WORDS[platform];
  useEffect(() => {
    let live = true;
    void executionTasksAction(resourceId, row.name).then((result) => {
      if (!live) return;
      if ('error' in result) setError(result.error);
      else setTasks(result.tasks);
    });
    return () => {
      live = false;
    };
  }, [resourceId, row.name]);
  const readLogs = (task: string | null, previous: boolean) =>
    start(async () => {
      setLogError(null);
      const result = await executionLogsAction(resourceId, row.name, task, previous);
      if ('error' in result) setLogError(message(result.error));
      else setLogs({ key: `${task ?? '*'}${previous ? ':previous' : ''}`, lines: result.lines });
    });
  const now = clock();
  return (
    <div className="stack">
      {row.message ? <Notice tone={row.state === 'failed' ? 'crit' : 'info'}>{row.message}</Notice> : null}
      {error ? <Notice tone="crit">{message(error)}</Notice> : null}
      {tasks === null && !error ? <TableSkeleton rows={3} columns={4} /> : null}
      {tasks && tasks.length ? (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{t(words.part)}</th>
                <th>{t('executions.col.state')}</th>
                <th>{t('executions.col.started')}</th>
                <th>{t('executions.col.duration')}</th>
                <th>{t('executions.col.exitCode')}</th>
                <th>{t(words.retries)}</th>
                <th>{t('executions.col.message')}</th>
                {allowed('resources.executions.logs') ? <th /> : null}
              </tr>
            </thead>
            <tbody>
              {tasks.map((task) => {
                const key = platform === 'cloud_run' ? String(task.index ?? '') : task.name;
                return (
                  <tr key={task.name}>
                    <td className="mono xs">{platform === 'cloud_run' ? `#${task.index ?? '—'}` : task.name}</td>
                    <td>
                      <StateChip state={task.state} />
                    </td>
                    <td className="xs">{task.started ? format.dateTime(task.started) : '—'}</td>
                    <td className="xs num">{format.duration(durationSeconds(task.started, task.finished, now))}</td>
                    <td className="xs num">{task.exitCode ?? '—'}</td>
                    <td className="xs num">{task.retries}</td>
                    <td className="xs explorer-cell" title={task.message ?? undefined}>
                      {task.message ?? (task.node ? t('executions.onNode', { node: task.node }) : '—')}
                    </td>
                    {allowed('resources.executions.logs') ? (
                      <td>
                        <span className="row">
                          <button type="button" className="btn btn-sm btn-ghost" disabled={pending} onClick={() => readLogs(key, false)}>
                            <Icon name="logs" size={14} />
                            {t('executions.logs.task')}
                          </button>
                          {JOB_ABILITIES[platform].previous && task.retries > 0 ? (
                            <button type="button" className="btn btn-sm btn-ghost" disabled={pending} onClick={() => readLogs(key, true)}>
                              {t('executions.logs.previous')}
                            </button>
                          ) : null}
                        </span>
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : tasks && platform !== 'azure_job' ? (
        <span className="muted xs">{t('executions.noTasks')}</span>
      ) : null}
      {allowed('resources.executions.logs') ? (
        <div className="row wrap">
          <button type="button" className="btn btn-sm" disabled={pending} onClick={() => readLogs(null, false)}>
            <Icon name="logs" size={14} />
            {t('executions.logs.all')}
          </button>
          {row.logUrl ? (
            <a className="btn btn-sm btn-ghost" href={row.logUrl} target="_blank" rel="noreferrer">
              <Icon name="external" size={14} />
              {t(words.console)}
            </a>
          ) : null}
          {logs ? <span className="muted xs">{t('executions.logs.showing', { count: logs.lines.length })}</span> : null}
        </div>
      ) : null}
      {logError ? <Notice tone="crit">{logError}</Notice> : null}
      {logs ? <LogView lines={logs.lines} /> : null}
    </div>
  );
}

function SchedulesPanel({ resourceId, view }: { resourceId: string; view: ExecutionsView }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const outcome = useOutcome();
  const toggle = async (schedule: JobSchedule) => {
    outcome(await scheduleAction(resourceId, schedule.id, !schedule.paused, true));
    outcome(await scheduleAction(resourceId, schedule.id, !schedule.paused, false));
    router.refresh();
  };
  const cron = view.platform === 'kubernetes';
  const words = WORDS[view.platform];
  const mayPause = allowed('resources.executions.schedule') && view.schedules.some((schedule) => !schedule.fixed);
  return (
    <Panel title={t('executions.schedules.title')} icon="calendar">
      <div className="stack">
        <p className="muted small">{t(words.schedules)}</p>
        {view.scheduleError ? <Notice tone="warn">{t(words.unreadable, { error: view.scheduleError })}</Notice> : null}
        {view.schedules.length ? (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('executions.col.schedule')}</th>
                  <th>{t('executions.col.expression')}</th>
                  <th>{t('executions.col.state')}</th>
                  <th>{t('executions.col.lastRun')}</th>
                  {cron ? null : <th>{t('executions.col.nextRun')}</th>}
                  {mayPause ? <th /> : null}
                </tr>
              </thead>
              <tbody>
                {view.schedules.map((schedule) => (
                  <tr key={schedule.id}>
                    <td className="mono xs">{schedule.label}</td>
                    <td className="mono xs">
                      {schedule.schedule || '—'}
                      {schedule.timeZone ? <span className="muted"> · {schedule.timeZone}</span> : null}
                    </td>
                    <td>{schedule.paused ? <Chip tone="warn">{t(words.paused)}</Chip> : <Chip tone="ok">{t('executions.schedules.active')}</Chip>}</td>
                    <td className="xs">{schedule.lastRun ? format.dateTime(schedule.lastRun) : '—'}</td>
                    {cron ? null : <td className="xs">{schedule.nextRun ? format.dateTime(schedule.nextRun) : '—'}</td>}
                    {mayPause ? (
                      <td>
                        {schedule.fixed ? null : schedule.paused ? (
                          <ConfirmButton
                            small
                            icon="play"
                            label={t('executions.schedules.resume')}
                            title={t('executions.schedules.resume')}
                            body={t(words.resumeBody, { schedule: schedule.label })}
                            confirmLabel={t('executions.schedules.resume')}
                            onConfirm={() => toggle(schedule)}
                          />
                        ) : (
                          <ConfirmButton
                            small
                            icon="stop"
                            label={t(words.pause)}
                            title={t(words.pause)}
                            body={t(words.pauseBody, { schedule: schedule.label })}
                            confirmLabel={t(words.pause)}
                            onConfirm={() => toggle(schedule)}
                          />
                        )}
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : view.scheduleError ? null : (
          <span className="muted xs">{t(words.noSchedule)}</span>
        )}
      </div>
    </Panel>
  );
}

function RunPanel({ resourceId, view }: { resourceId: string; view: ExecutionsView }) {
  const t = useTranslator();
  const router = useRouter();
  const message = useMessage();
  const outcome = useOutcome();
  const [replaceArgs, setReplaceArgs] = useState(false);
  const [args, setArgs] = useState((view.job?.args ?? []).join('\n'));
  const [env, setEnv] = useState('');
  const [tasks, setTasks] = useState('');
  const [timeout, setTimeoutValue] = useState('');
  const [checked, setChecked] = useState<{ tone: 'ok' | 'crit'; text: string } | null>(null);
  const [started, setStarted] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const overrides: RunOverrides = {
    args: replaceArgs ? argsFromText(args) : null,
    env: envFromText(env),
    taskCount: tasks.trim() ? Math.round(Number(tasks)) : null,
    timeoutSeconds: timeout.trim() ? Math.round(Number(timeout)) : null,
  };
  const numbersBad = (overrides.taskCount !== null && !(overrides.taskCount >= 1)) || (overrides.timeoutSeconds !== null && !(overrides.timeoutSeconds >= 1));
  const invalid = numbersBad ? 'executions.error.number' : checkOverrides(overrides);
  const cron = view.platform === 'kubernetes';
  const words = WORDS[view.platform];
  const can = JOB_ABILITIES[view.platform];
  const summary = [
    overrides.args !== null ? t('executions.run.summaryArgs', { count: overrides.args.length }) : null,
    overrides.env.length ? t('executions.run.summaryEnv', { names: overrides.env.map((entry) => entry.name).join(', ') }) : null,
    overrides.taskCount !== null ? t('executions.run.summaryTasks', { count: overrides.taskCount }) : null,
    overrides.timeoutSeconds !== null ? t('executions.run.summaryTimeout', { seconds: overrides.timeoutSeconds }) : null,
  ].filter(Boolean);
  return (
    <Panel title={t('executions.run.title')} icon="play">
      <div className="stack">
        <p className="muted small">{t(words.run)}</p>
        <div className="form-grid">
          <label className="check full">
            <input type="checkbox" checked={replaceArgs} onChange={(event) => setReplaceArgs(event.target.checked)} />
            <span>{t('executions.run.replaceArgs')}</span>
          </label>
          {replaceArgs ? (
            <div className="field full">
              <label htmlFor="ex-args">{t('executions.run.args')}</label>
              <textarea id="ex-args" className="input mono" rows={4} value={args} onChange={(event) => setArgs(event.target.value)} />
              <span className="hint">{t('executions.run.argsHint')}</span>
            </div>
          ) : null}
          <div className="field full">
            <label htmlFor="ex-env">{t('executions.run.env')}</label>
            <textarea id="ex-env" className="input mono" rows={3} value={env} onChange={(event) => setEnv(event.target.value)} placeholder="KEY=value" />
            <span className="hint">{t('executions.run.envHint')}</span>
          </div>
          {can.taskCount ? <div className="field">
            <label htmlFor="ex-tasks">{t(cron ? 'executions.run.completions' : 'executions.run.tasks')}</label>
            <input id="ex-tasks" className="input num" type="number" min={1} value={tasks} placeholder={String(view.job?.taskCount ?? 1)} onChange={(event) => setTasks(event.target.value)} />
          </div> : null}
          {can.timeout ? <div className="field">
            <label htmlFor="ex-timeout">{t('executions.run.timeout')}</label>
            <input id="ex-timeout" className="input num" type="number" min={1} value={timeout} placeholder={view.job?.timeoutSeconds ? String(view.job.timeoutSeconds) : '—'} onChange={(event) => setTimeoutValue(event.target.value)} />
            <span className="hint">{t(words.timeoutHint)}</span>
          </div> : null}
        </div>
        {invalid ? <span className="error-text xs">{t(invalid as MessageKey)}</span> : null}
        {checked ? <span className={checked.tone === 'ok' ? 'ok-text xs' : 'error-text xs'}>{checked.text}</span> : null}
        {started ? <Notice tone="ok">{t('executions.run.started', { execution: started })}</Notice> : null}
        <div className="row wrap">
          <button
            type="button"
            className="btn"
            disabled={Boolean(invalid) || pending}
            onClick={() =>
              start(async () => {
                setChecked(null);
                const result = await runJobAction(resourceId, overrides, true);
                setChecked('error' in result ? { tone: 'crit', text: message(result.error) } : { tone: 'ok', text: t('executions.run.checked') });
              })
            }
          >
            <Icon name="check" size={14} />
            {t('executions.check')}
          </button>
          <ConfirmButton
            variant="primary"
            icon="play"
            disabled={Boolean(invalid)}
            label={t('executions.run.now')}
            title={t('executions.run.confirmTitle', { name: view.resourceName })}
            body={summary.length ? t('executions.run.confirmOverrides', { overrides: summary.join(' · ') }) : t('executions.run.confirmPlain')}
            confirmLabel={t('executions.run.now')}
            onConfirm={async () => {
              outcome(await runJobAction(resourceId, overrides, true));
              const result = await runJobAction(resourceId, overrides, false);
              outcome(result);
              setStarted('execution' in result ? (result.execution ?? '—') : '—');
              router.refresh();
            }}
          />
        </div>
      </div>
    </Panel>
  );
}

export function ExecutionsScreen({ slug, resource, view }: { slug: string; resource: { id: string; name: string }; view: ExecutionsView }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const outcome = useOutcome();
  const [open, setOpen] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const active = view.rows.some((row) => canCancel(row.state));
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => router.refresh(), 10_000);
    return () => clearInterval(timer);
  }, [active, router]);
  const act = async (action: 'cancel' | 'delete', name: string) => {
    outcome(await executionAction(resource.id, action, name, true));
    outcome(await executionAction(resource.id, action, name, false));
    if (open === name && action === 'delete') setOpen(null);
    router.refresh();
  };
  const words = WORDS[view.platform];
  const can = JOB_ABILITIES[view.platform];
  const rows = view.rows.filter((row) => (filter === 'all' ? true : filter === 'active' ? canCancel(row.state) : row.state === 'failed'));
  const finished = view.rows.filter((row) => row.state === 'succeeded' || row.state === 'failed').slice(0, 20);
  const successRate = finished.length ? finished.filter((row) => row.state === 'succeeded').length / finished.length : null;
  const now = clock();
  const job = view.job;
  return (
    <div className="page">
      <PageHead eyebrow={<Trail steps={[{ label: t('nav.resources'), href: `/p/${slug}/resources` }]} />} title={resource.name} lede={t(words.lede)} />
      {view.error ? <Notice tone="crit">{view.error}</Notice> : null}
      {view.suspended ? <Notice tone="warn">{t('executions.suspendedNote')}</Notice> : null}
      {allowed('resources.executions.run') ? <Notice>{t('executions.dryRunNote')}</Notice> : null}
      <div className="split">
        <Panel title={t('executions.job.title')} icon="worker">
          {job ? (
            <Kv
              items={[
                [t('executions.job.image'), <span key="image" className="mono xs">{job.image ?? '—'}</span>],
                [t('executions.job.command'), <span key="command" className="mono xs">{[...job.command, ...job.args].join(' ') || '—'}</span>],
                [t('executions.job.env'), job.envNames.length ? <span key="env" className="mono xs">{job.envNames.join(', ')}</span> : '—'],
                [t(words.parts), format.number(job.taskCount)],
                [t('executions.job.parallelism'), job.parallelism ? format.number(job.parallelism) : job.taskCount === null ? '—' : t('executions.job.unlimited')],
                [t(words.partRetries), format.number(job.maxRetries)],
                [t('executions.job.timeout'), job.timeoutSeconds ? format.duration(job.timeoutSeconds) : '—'],
                [t('executions.job.account'), <span key="sa" className="mono xs">{job.serviceAccount ?? '—'}</span>],
                [t('executions.job.count'), format.number(job.executionCount)],
                [t('executions.job.successRate'), successRate === null ? '—' : t('executions.job.successRateValue', { pct: Math.round(successRate * 100), count: finished.length })],
              ]}
            />
          ) : (
            <span className="muted xs">—</span>
          )}
        </Panel>
        <SchedulesPanel resourceId={resource.id} view={view} />
      </div>
      {can.briefHistory ? <Notice>{t('executions.briefHistory')}</Notice> : null}
      <Panel
        title={t('executions.history')}
        icon="layers"
        actions={<Segmented<Filter> value={filter} onChange={setFilter} options={[{ value: 'all', label: t('executions.filter.all') }, { value: 'active', label: t('executions.filter.active') }, { value: 'failed', label: t('executions.filter.failed') }]} />}
      >
        {rows.length ? (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('executions.col.execution')}</th>
                  <th>{t('executions.col.state')}</th>
                  <th>{t('executions.col.trigger')}</th>
                  <th>{t('executions.col.created')}</th>
                  <th>{t('executions.col.duration')}</th>
                  <th>{t('executions.col.tasks')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <Fragment key={row.name}>
                    <tr>
                      <td className="mono xs">{row.name}</td>
                      <td>
                        <span className="row">
                          <StateChip state={row.state} />
                          {row.cancelledBy ? <span className="muted xs">{t('executions.cancelledBy', { who: row.cancelledBy })}</span> : null}
                        </span>
                      </td>
                      <td className="xs">
                        <span className="row">
                          <Chip tone={row.trigger === 'schedule' ? 'info' : 'muted'}>{t(`executions.trigger.${row.trigger}` as MessageKey)}</Chip>
                          {row.by ? (
                            <span className="muted xs explorer-cell" title={row.by}>
                              {row.by}
                            </span>
                          ) : null}
                        </span>
                      </td>
                      <td className="xs">{row.created ? format.dateTime(row.created) : '—'}</td>
                      <td className="xs num">{format.duration(durationSeconds(row.started, row.finished, now))}</td>
                      <td className="xs num">
                        {t('executions.tasksValue', { done: row.tasks.succeeded, total: row.tasks.total })}
                        {row.tasks.running ? <span className="muted"> · {t('executions.tasksRunning', { count: row.tasks.running })}</span> : null}
                        {row.tasks.failed ? <span className="error-text"> · {t('executions.tasksFailed', { count: row.tasks.failed })}</span> : null}
                      </td>
                      <td>
                        <span className="row">
                          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setOpen(open === row.name ? null : row.name)} aria-expanded={open === row.name}>
                            <Icon name={open === row.name ? 'chevron' : 'down'} size={14} />
                            {t('executions.details')}
                          </button>
                          {allowed('resources.executions.run') && canCancel(row.state) ? (
                            <ConfirmButton
                              small
                              icon="stop"
                              label={t('executions.cancel')}
                              title={t('executions.cancel')}
                              body={t(words.cancelBody, { execution: row.name })}
                              confirmLabel={t('executions.cancel')}
                              onConfirm={() => act('cancel', row.name)}
                            />
                          ) : null}
                          {allowed('resources.executions.run') && can.remove && !canCancel(row.state) ? (
                            <ConfirmButton
                              small
                              variant="danger"
                              icon="trash"
                              label={t('executions.delete')}
                              title={t('executions.delete')}
                              body={t(words.deleteBody, { execution: row.name })}
                              confirmLabel={t('executions.delete')}
                              onConfirm={() => act('delete', row.name)}
                            />
                          ) : null}
                        </span>
                      </td>
                    </tr>
                    {open === row.name ? (
                      <tr>
                        <td colSpan={7}>
                          <ExecutionDetail resourceId={resource.id} row={row} platform={view.platform} />
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title={t(view.rows.length ? 'executions.emptyFilter' : 'executions.empty')} body={view.rows.length ? undefined : t(words.empty)} />
        )}
      </Panel>
      {allowed('resources.executions.run') && !view.error ? <RunPanel resourceId={resource.id} view={view} /> : null}
    </div>
  );
}
