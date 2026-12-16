'use client';

import Link from 'next/link';
import { useMemo } from 'react';
import type { RunRow, TestsOverview } from '@/services/tests/runs';
import { useNumberLocale, useTranslator } from '@/shared/i18n/provider';
import { useNow, useTimeZone } from '@/shared/lib/clock';
import { useFormat } from '@/shared/lib/format';
import type { StackedBucket } from '@/shared/ui/charts';
import { StackedBars } from '@/shared/ui/charts';
import { ButtonLink, Empty, Panel } from '@/shared/ui/primitives';
import { RunState, TargetChip, typeLabel, useSeconds } from './shared';

const DAYS = 14;

function dayKey(at: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at));
}

export function RunTable({ project, rows }: { project: { slug: string }; rows: RunRow[] }) {
  const t = useTranslator();
  const format = useFormat();
  const seconds = useSeconds();
  return (
    <div className="table-wrap">
      <table className="table compact">
        <thead>
          <tr>
            <th>{t('tests.col.name')}</th>
            <th>{t('tests.col.type')}</th>
            <th>{t('tests.col.target')}</th>
            <th>{t('tests.col.result')}</th>
            <th className="num">{t('tests.col.steps')}</th>
            <th className="num">{t('tests.col.duration')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td>
                <Link href={`/p/${project.slug}/tests/runs/${row.id}`}>{row.name}</Link>
                <div className="xs faint">
                  {format.dateTime(row.startedAt)} · {t(`tests.trigger.${row.trigger === 'schedule' ? 'schedule' : 'manual'}`)}
                </div>
              </td>
              <td className="small">{typeLabel(t, row.type)}</td>
              <td>
                <TargetChip target={row.target} />
              </td>
              <td>
                <RunState status={row.status} verdict={row.verdict} />
              </td>
              <td className="num small">{row.summary.passed + row.summary.failed + row.summary.skipped ? t('tests.stepsCount', { passed: row.summary.passed, failed: row.summary.failed }) : '—'}</td>
              <td className="num small">{row.endedAt ? seconds((row.endedAt - row.startedAt) / 1000) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function TestsOverviewView({ project, overview }: { project: { id: string; slug: string }; overview: TestsOverview }) {
  const t = useTranslator();
  const format = useFormat();
  const now = useNow();
  const timeZone = useTimeZone();
  const locale = useNumberLocale();
  const buckets = useMemo<StackedBucket[]>(() => {
    const out = new Map<string, StackedBucket>();
    for (let back = DAYS - 1; back >= 0; back -= 1) {
      const at = now - back * 86_400_000;
      const key = dayKey(at, timeZone);
      out.set(key, { key, label: new Date(at).toLocaleDateString(locale, { month: 'short', day: 'numeric', timeZone }), total: 0, values: { passed: 0, failed: 0, other: 0 } });
    }
    for (const run of overview.trend) {
      const bucket = out.get(dayKey(run.at, timeZone));
      if (!bucket) continue;
      const series = run.verdict === 'passed' ? 'passed' : run.verdict === 'failed' ? 'failed' : 'other';
      bucket.values[series] += 1;
      bucket.total += 1;
    }
    return [...out.values()];
  }, [overview.trend, now, timeZone, locale]);
  const passed = overview.trend.filter((run) => run.verdict === 'passed').length;
  const failed = overview.trend.filter((run) => run.verdict === 'failed').length;
  const judged = passed + failed;
  return (
    <div className="stack-lg">
      <div className="grid cols-4">
        <div className="panel tile">
          <span className="tile-label">{t('tests.overview.runs')}</span>
          <span className="tile-value">{format.number(overview.trend.length)}</span>
          <span className="tile-sub">{t('tests.overview.scenarios', { count: overview.scenarios })}</span>
        </div>
        <div className={`panel tile ${judged ? (failed / judged > 0.2 ? 'crit' : failed ? 'warn' : 'ok') : ''}`}>
          <span className="tile-label">{t('tests.overview.passRate')}</span>
          <span className="tile-value">{judged ? format.percent((passed / judged) * 100, 0) : '—'}</span>
          <span className="tile-sub">{t('tests.stepsCount', { passed, failed })}</span>
        </div>
        <div className="panel tile">
          <span className="tile-label">{t('tests.overview.running')}</span>
          <span className="tile-value">{format.number(overview.running.length)}</span>
          <span className="tile-sub">{overview.running.length ? <Link href={`/p/${project.slug}/tests/runs/${overview.running[0].id}`}>{overview.running[0].name}</Link> : t('tests.overview.idle')}</span>
        </div>
        <div className="panel tile">
          <span className="tile-label">{t('tests.overview.scheduled')}</span>
          <span className="tile-value">{format.number(overview.scheduled.length)}</span>
          <span className="tile-sub">{t('tests.overview.scheduledSub')}</span>
        </div>
      </div>
      <Panel title={t('tests.overview.trend')} icon="activity">
        <StackedBars
          buckets={buckets}
          series={[
            { key: 'passed', label: t('chaos.verdict.passed'), color: 'var(--ok)' },
            { key: 'failed', label: t('chaos.verdict.failed'), color: 'var(--crit)' },
            { key: 'other', label: t('tests.overview.other'), color: 'var(--text-3)' },
          ]}
          format={(value) => format.number(value)}
          empty={t('tests.overview.trendEmpty')}
          height={180}
        />
      </Panel>
      <div className="split">
        <Panel title={t('tests.overview.recent')} icon="logs" actions={<ButtonLink small variant="ghost" href={`/p/${project.slug}/tests?tab=runs`}>{t('common.viewAll')}</ButtonLink>}>
          {overview.recent.length ? <RunTable project={project} rows={overview.recent} /> : <Empty title={t('tests.overview.noRuns')} body={t('tests.overview.noRunsBody')} action={<ButtonLink small variant="primary" icon="search" href={`/p/${project.slug}/tests?tab=scenarios`}>{t('tests.scan.title')}</ButtonLink>} />}
        </Panel>
        <div className="stack-lg">
          <Panel title={t('tests.overview.scheduledTitle')} icon="clock">
            {overview.scheduled.length ? (
              <div className="stack" style={{ gap: 8 }}>
                {overview.scheduled.map((row) => (
                  <div key={row.id} className="row spread wrap" style={{ gap: 8 }}>
                    <Link href={`/p/${project.slug}/tests/scenarios/${row.id}`}>{row.name}</Link>
                    <span className="xs faint mono">
                      {row.cron} · {row.timeZone}
                      {row.lastRunAt ? ` · ${format.ago(row.lastRunAt)}` : ''}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="small muted">{t('tests.overview.noScheduled')}</p>
            )}
          </Panel>
          <Panel title={t('tests.overview.regression')} icon="rocket">
            <div className="stack" style={{ gap: 10 }}>
              <p className="small muted">{t('tests.overview.regressionBody')}</p>
              <div>
                <ButtonLink small icon="chevron" href={`/p/${project.slug}/delivery?tab=pipelines`}>
                  {t('tests.overview.regressionOpen')}
                </ButtonLink>
              </div>
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
