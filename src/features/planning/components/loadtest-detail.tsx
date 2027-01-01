'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useAllowed } from '@/features/access/components/access-provider';
import type { LoadSeries, LoadTestRow } from '@/services/planning/loadtests';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { AreaChart } from '@/shared/ui/charts';
import { ActionButton, ConfirmButton } from '@/shared/ui/interactive';
import { Chip, Kv, Notice, Panel } from '@/shared/ui/primitives';
import { applyLoadTestAction, deleteLoadTestAction, reanalyseLoadTestAction } from '../actions';
import { CapacityChip } from './loadtests-view';

export function LoadTestDetail({
  project,
  row,
  series,
  configured,
}: {
  project: { id: string; slug: string };
  row: LoadTestRow;
  series: LoadSeries | null;
  configured: number | null;
}) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const { summary, analysis } = row;
  const checksShare = summary.checks && summary.checks.passes + summary.checks.fails > 0 ? summary.checks.passes / (summary.checks.passes + summary.checks.fails) : null;
  const span = { from: row.startedAt, to: row.endedAt };
  const ms = (value: number | null | undefined) => (value === null || value === undefined ? '—' : `${format.number(value, value < 10 ? 1 : 0)} ms`);
  return (
    <div className="stack-lg">
      <div className="grid cols-4">
        <div className="panel tile">
          <div className="tile-label">{t('loadtest.tile.rate')}</div>
          <div className="tile-value small">{format.rate(summary.requestRate ?? summary.iterationRate)}</div>
          <div className="tile-sub">{t('loadtest.tile.rateSub', { requests: format.compact(summary.requests ?? summary.iterations), duration: format.duration(summary.durationSec ?? (row.endedAt - row.startedAt) / 1000) })}</div>
        </div>
        <div className="panel tile">
          <div className="tile-label">{t('loadtest.tile.latency')}</div>
          <div className="tile-value small">{ms(summary.latencyMs?.p95)}</div>
          <div className="tile-sub">{t('loadtest.tile.latencySub', { med: ms(summary.latencyMs?.med), max: ms(summary.latencyMs?.max) })}</div>
        </div>
        <div className="panel tile">
          <div className="tile-label">{t('loadtest.tile.failed')}</div>
          <div className="tile-value small">{summary.failedShare === null ? '—' : format.percent(summary.failedShare, 2)}</div>
          <div className="tile-sub">{checksShare === null ? t('loadtest.tile.noChecks') : t('loadtest.tile.checks', { share: format.percent(checksShare, 1) })}</div>
        </div>
        <div className="panel tile">
          <div className="tile-label">{t('loadtest.tile.vus')}</div>
          <div className="tile-value small">{summary.vusMax === null ? '—' : format.number(summary.vusMax, 0)}</div>
          <div className="tile-sub">{t(`loadtest.format.${summary.format}` as MessageKey)}{summary.k6Version ? ` · k6 ${summary.k6Version}` : ''}</div>
        </div>
      </div>

      <Panel
        title={t('loadtest.verdict')}
        icon="gauge"
        actions={
          <div className="row" style={{ gap: 6 }}>
            {allowed('tests.loadTests.import') ? (
              <ActionButton small icon="refresh" action={async () => void (await reanalyseLoadTestAction(project.id, row.id))}>
                {t('loadtest.reanalyse')}
              </ActionButton>
            ) : null}
            {allowed('tests.loadTests.manage') ? (
              <ConfirmButton
                small
                variant="danger"
                icon="trash"
                label={t('common.delete')}
                title={t('loadtest.deleteTitle')}
                body={t('loadtest.deleteBody', { name: row.name })}
                confirmLabel={t('common.delete')}
                onConfirm={async () => {
                  await deleteLoadTestAction(project.id, row.id);
                  router.push(`/p/${project.slug}/tests?tab=loadtests`);
                }}
              />
            ) : null}
          </div>
        }
      >
        <div className="stack">
          <div className="row wrap" style={{ gap: 8 }}>
            <Chip tone={analysis.saturated ? 'warn' : 'info'}>{t(analysis.saturated ? 'loadtest.saturated' : 'loadtest.notSaturated')}</Chip>
            {analysis.signals.map((signal) => (
              <Chip key={signal} tone="warn">
                {t(`loadtest.signal.${signal}` as MessageKey)}
              </Chip>
            ))}
          </div>
          <Kv
            items={[
              [t('loadtest.peakRate'), `${format.rate(analysis.peakRate)} · ${t(`loadtest.rateSource.${analysis.rateSource ?? 'none'}` as MessageKey)}`],
              [t('loadtest.instances'), analysis.instances === null ? t('loadtest.instancesUnknown') : `${format.number(analysis.instances, analysis.instances < 10 ? 1 : 0)} · ${t(`loadtest.instancesSource.${analysis.instancesSource ?? 'given'}` as MessageKey)}`],
              [t('loadtest.perInstance'), analysis.perInstanceRate === null ? '—' : format.rate(analysis.perInstanceRate)],
              [t('loadtest.configured'), configured === null ? t('loadtest.configuredNone') : format.rate(configured)],
              [t('loadtest.window'), `${format.dateTime(row.startedAt)} → ${format.dateTime(row.endedAt)}`],
              [t('loadtest.field.resource'), row.resourceId ? <Link href={`/p/${project.slug}/resources/${row.resourceId}`}>{row.resourceName}</Link> : t('loadtest.field.noResource')],
            ]}
          />
          <div className="row wrap" style={{ gap: 8 }}>
            <CapacityChip kind={analysis.capacityKind} />
            <span className="small muted">{analysis.capacityKind === 'measured' ? t('loadtest.measuredHint') : analysis.capacityKind === 'lower-bound' ? t('loadtest.lowerBoundHint') : t('loadtest.noRateHint')}</span>
          </div>
          {row.resourceId && analysis.perInstanceRate && allowed('tests.loadTests.manage') ? (
            <div>
              <ConfirmButton
                variant="primary"
                small
                icon="check"
                label={t('loadtest.apply')}
                title={t('loadtest.applyTitle')}
                body={t('loadtest.applyBody', { resource: row.resourceName ?? '', from: configured === null ? t('loadtest.configuredNone') : format.rate(configured), to: format.rate(analysis.perInstanceRate) })}
                confirmLabel={t('loadtest.apply')}
                onConfirm={async () => {
                  const result = await applyLoadTestAction(project.id, row.id);
                  setError('error' in result ? result.error : null);
                }}
              />
              {row.appliedAt ? <span className="xs faint"> {t('loadtest.appliedAt', { at: format.dateTime(row.appliedAt), rate: format.rate(row.appliedRate) })}</span> : null}
            </div>
          ) : null}
          {analysis.serverPoints < 3 && row.resourceId ? <Notice tone="info">{t('loadtest.fewPoints')}</Notice> : null}
          {error ? <Notice tone="crit">{t(error as MessageKey)}</Notice> : null}
        </div>
      </Panel>

      {series ? (
        <div className="grid cols-2 align-start">
          <Panel title={t('loadtest.chart.rate')} icon="activity">
            <AreaChart window={span} format={(value) => format.rate(value)} empty={t('loadtest.chart.empty')} series={[{ label: t('loadtest.chart.served'), color: 'var(--accent)', points: series.rate }]} />
          </Panel>
          <Panel title={t('loadtest.chart.instances')} icon="layers">
            <AreaChart window={span} format={(value) => format.number(value, 1)} empty={t('loadtest.chart.empty')} series={[{ label: t('loadtest.instances'), color: 'var(--ok)', points: series.instances }]} />
          </Panel>
          {series.latency.length ? (
            <Panel title={t('loadtest.chart.latency')} icon="clock">
              <AreaChart window={span} format={(value) => `${format.number(value, 0)} ms`} empty={t('loadtest.chart.empty')} series={[{ label: t('loadtest.chart.latencyMean'), color: 'var(--warn)', points: series.latency }]} />
            </Panel>
          ) : null}
          {series.errors.length ? (
            <Panel title={t('loadtest.chart.errors')} icon="alert">
              <AreaChart window={span} format={(value) => format.percent(value / 100, 2)} empty={t('loadtest.chart.empty')} series={[{ label: t('loadtest.chart.errorPct'), color: 'var(--crit)', points: series.errors }]} />
            </Panel>
          ) : null}
          {series.backlog.length ? (
            <Panel title={t('loadtest.chart.backlog')} icon="layers">
              <AreaChart window={span} format={(value) => format.compact(value)} empty={t('loadtest.chart.empty')} series={[{ label: t('loadtest.chart.backlog'), color: 'var(--warn)', points: series.backlog }]} />
            </Panel>
          ) : null}
        </div>
      ) : null}

      <Panel title={t('loadtest.thresholds')} icon="shield">
        {!summary.thresholds.length ? (
          <div className="small muted">{summary.format === 'k6-summary' ? t('loadtest.thresholds.notInFormat') : t('loadtest.thresholds.none')}</div>
        ) : (
          <table className="table compact">
            <thead>
              <tr>
                <th>{t('loadtest.thresholds.metric')}</th>
                <th>{t('loadtest.thresholds.expression')}</th>
                <th>{t('loadtest.thresholds.result')}</th>
              </tr>
            </thead>
            <tbody>
              {summary.thresholds.map((item) => (
                <tr key={`${item.metric}:${item.expression}`}>
                  <td className="mono small">{item.metric}</td>
                  <td className="mono small">{item.expression}</td>
                  <td>{item.ok ? <Chip tone="ok">{t('loadtest.thresholds.ok')}</Chip> : <Chip tone="crit">{t('loadtest.thresholds.crossed')}</Chip>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
    </div>
  );
}
