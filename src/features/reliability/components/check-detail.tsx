'use client';

import { useState } from 'react';
import { GapLine } from '@/features/resources/components/collect-error';
import type { CheckDetail } from '@/services/checks/manage';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import type { ChartMarker } from '@/shared/ui/charts';
import { AreaChart } from '@/shared/ui/charts';
import { Modal } from '@/shared/ui/interactive';
import { Chip, Empty, Kv, Panel } from '@/shared/ui/primitives';
import { CheckActions, checkTone } from './checks-view';
import { CheckEditor } from './check-editor';
import { ResultView } from './shared';

export function CheckDetailView({ project, detail, resources, markers, canOperate, canConfigure }: { project: { id: string }; detail: CheckDetail; resources: { id: string; name: string }[]; markers: ChartMarker[]; canOperate: boolean; canConfigure: boolean }) {
  const t = useTranslator();
  const format = useFormat();
  const [editing, setEditing] = useState(false);
  const [opened, setOpened] = useState<CheckDetail['runs'][number] | null>(null);
  const gapMs = detail.range.bucketSec * 2_500;
  return (
    <div className="stack">
      <Panel title={detail.name} icon="pulse" actions={<CheckActions project={project} row={detail} canOperate={canOperate} canConfigure={canConfigure} onEdit={() => setEditing(true)} />}>
        <Kv
          items={[
            [t('check.status'), <Chip key="s" tone={checkTone(detail)}>{!detail.enabled ? t('common.disabled') : detail.lastOk === null ? t('check.pending') : detail.lastOk ? t('check.passing') : t('check.failing')}</Chip>],
            [t('check.target'), <span key="t" className="mono small">{detail.target}</span>],
            [t('check.field.interval'), detail.intervalSec < 60 ? t('check.everySeconds', { n: detail.intervalSec }) : t('check.everyMinutes', { n: detail.intervalSec / 60 })],
            [t('check.field.failAfter'), t('check.failAfterLine', { n: detail.failAfter, severity: t(`severity.${detail.severity}`) })],
            [t('check.uptime'), detail.uptime24h === null ? '—' : format.percent(detail.uptime24h, 3)],
            [t('check.lastRun'), detail.lastRunAt ? format.dateTime(detail.lastRunAt) : '—'],
          ]}
        />
        {detail.lastOk === null ? <GapLine error={detail.lastError} /> : null}
      </Panel>
      <div className="grid cols-2">
        <Panel title={t('check.availabilityChart')} icon="activity">
          <AreaChart
            series={[{ label: t('check.uptime'), color: 'var(--chart-3)', points: detail.series.map((point) => ({ at: point.at, value: point.up * 100 })) }]}
            format={(value) => `${format.number(value, 0)}%`}
            empty={t('chart.empty')}
            window={detail.range}
            gapMs={gapMs}
            maxValue={100}
            markers={markers}
          />
        </Panel>
        <Panel title={t('check.latencyChart')} icon="clock">
          <AreaChart
            series={[{ label: t('check.latency'), color: 'var(--chart-1)', points: detail.series.filter((point) => point.ms !== null).map((point) => ({ at: point.at, value: point.ms ?? 0 })) }]}
            format={(value) => `${format.number(value, 0)} ms`}
            empty={t('chart.empty')}
            window={detail.range}
            gapMs={gapMs}
            markers={markers}
          />
        </Panel>
      </div>
      <Panel title={t('check.lastResult')} icon="info">
        {detail.lastResult ? <ResultView result={detail.lastResult} /> : <Empty title={t('check.neverRan')} />}
      </Panel>
      <Panel title={t('check.runs')} icon="clock">
        <p className="xs muted">{t('check.runsHint')}</p>
        {!detail.runs.length ? (
          <Empty title={t('check.noRuns')} />
        ) : (
          <div className="table-wrap">
            <table className="table compact">
              <tbody>
                {detail.runs.map((run) => (
                  <tr key={run.id}>
                    <td>
                      <Chip tone={run.ok ? 'ok' : 'crit'}>{run.ok ? t('check.result.passed') : t('check.result.failed')}</Chip>
                    </td>
                    <td className="small">{format.dateTime(run.at)}</td>
                    <td className="small num">{run.latencyMs === null ? '—' : `${format.number(run.latencyMs, 0)} ms`}</td>
                    <td className="xs mono error-text">{run.error ?? ''}</td>
                    <td>
                      <button type="button" className="btn btn-sm btn-ghost" onClick={() => setOpened(run)}>
                        {t('check.details')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      {opened ? (
        <Modal open onClose={() => setOpened(null)} size="lg" title={format.dateTime(opened.at)}>
          <ResultView result={opened.result} />
        </Modal>
      ) : null}
      {editing ? <CheckEditor project={project} row={detail} resources={resources} onClose={() => setEditing(false)} /> : null}
    </div>
  );
}
