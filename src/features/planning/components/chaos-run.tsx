'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { Condition } from '@/core/planning/chaos';
import { BASELINE_MIN, seriesKey } from '@/core/planning/chaos';
import { useAllowed } from '@/features/access/components/access-provider';
import type { RunDetail } from '@/services/planning/chaos';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useNow } from '@/shared/lib/clock';
import { useFormat } from '@/shared/lib/format';
import { AutoRefresh } from '@/shared/ui/auto-refresh';
import type { ChartLine, ChartMarker } from '@/shared/ui/charts';
import { AreaChart } from '@/shared/ui/charts';
import { ActionButton, ConfirmButton } from '@/shared/ui/interactive';
import { Chip, Kv, Notice, Panel } from '@/shared/ui/primitives';
import { confirmRestoredAction, finishRunAction, stopRunAction } from '../actions';
import { VerdictChip } from './shared';

const CHARTS = 6;

function compact(value: number | null | undefined, format: ReturnType<typeof useFormat>): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const size = Math.abs(value);
  return format.number(value, size >= 100 ? 0 : size >= 10 ? 1 : 2);
}

export function ChaosRunView({ project, detail }: { project: { id: string; slug: string }; detail: RunDetail }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const now = useNow();
  const [all, setAll] = useState(false);
  const { run, plan, phases } = detail;
  const names = new Map(plan.watch.map((item) => [item.resourceId, item.name]));
  const describe = (condition: Condition) => `${names.get(condition.resourceId) ?? condition.resourceId} · ${condition.key} ${condition.op === 'lte' ? '≤' : '≥'} ${format.number(condition.value, 2)}`;
  const live = run.status !== 'completed';
  const rollbackStuck = run.rollback.needed && run.rollback.doneAt === null && run.status !== 'running';
  const recoveredIn = run.recoveredAt && run.endedAt ? format.duration(Math.max(0, run.recoveredAt - run.endedAt) / 1000) : null;
  const markers: ChartMarker[] = [
    { at: phases.faultAt, label: t('chaos.marker.fault'), tone: 'crit' },
    ...(run.endedAt ? [{ at: run.endedAt, label: t('chaos.marker.end'), tone: 'warn' as const }] : []),
    ...(run.recoveredAt ? [{ at: run.recoveredAt, label: t('chaos.marker.recovered'), tone: 'accent' as const }] : []),
  ];
  const ordered = [...detail.observations].sort((a, b) => Number(b.resourceId === run.targetId) - Number(a.resourceId === run.targetId) || Number(b.affected) - Number(a.affected));
  const charted = all ? ordered : ordered.slice(0, CHARTS);
  const span = { from: phases.baselineFrom, to: live ? Math.max(now, phases.until) : phases.until };

  return (
    <div className="stack-lg">
      <AutoRefresh when={live} everyMs={5000} />
      <div className="grid cols-4">
        <div className="panel tile">
          <div className="tile-label">{t('chaos.col.status')}</div>
          <div className="tile-value small">{t(`chaos.status.${run.status}` as MessageKey)}</div>
          <div className="tile-sub">
            {run.status === 'running'
              ? t('chaos.endsIn', { time: format.duration(Math.max(0, (run.endsAt - now) / 1000)) })
              : run.status === 'recovering'
                ? t('chaos.watchingUntil', { at: format.dateTime(phases.endedAt + plan.recoveryMin * 60_000) })
                : run.endReason
                  ? t(`chaos.endReason.${run.endReason}` as MessageKey)
                  : '—'}
          </div>
        </div>
        <div className="panel tile">
          <div className="tile-label">{t('chaos.col.fault')}</div>
          <div className="tile-value small">{plan.fault.type === 'scale' ? t('chaos.fault.scaleTo', { instances: plan.fault.instances }) : t('chaos.fault.manual')}</div>
          <div className="tile-sub">
            {plan.targetName} · {t('chaos.minutes', { value: plan.durationMin })}
          </div>
        </div>
        <div className="panel tile">
          <div className="tile-label">{t('chaos.col.recovery')}</div>
          <div className="tile-value small">{recoveredIn ?? '—'}</div>
          <div className="tile-sub">{recoveredIn ? t('chaos.recoveredAt', { at: format.dateTime(run.recoveredAt) }) : run.status === 'running' ? t('chaos.recoveryAfter') : t('chaos.notRecovered')}</div>
        </div>
        <div className="panel tile">
          <div className="tile-label">{t('chaos.col.verdict')}</div>
          <div className="tile-value small">{run.status === 'completed' ? <VerdictChip verdict={run.verdict} /> : t('chaos.verdictPending')}</div>
          <div className="tile-sub">{t('chaos.startedAt', { at: format.dateTime(run.startedAt) })}</div>
        </div>
      </div>

      {rollbackStuck ? (
        <Notice tone="crit">
          <div className="stack" style={{ gap: 6 }}>
            <span>
              {t('chaos.rollbackStuck', { target: plan.targetName, instances: run.rollback.previous ?? 0, attempts: run.rollback.attempts })}
              {run.rollback.error ? <span className="mono xs"> {run.rollback.error}</span> : null}
            </span>
            {allowed('tests.chaos.run') ? (
              <div>
                <ConfirmButton
                  small
                  variant="danger"
                  icon="check"
                  label={t('chaos.restoredByHand')}
                  title={t('chaos.restoredTitle')}
                  body={t('chaos.restoredBody', { target: plan.targetName, instances: run.rollback.previous ?? 0 })}
                  confirmLabel={t('chaos.restoredByHand')}
                  onConfirm={() => confirmRestoredAction(project.id, run.id)}
                />
              </div>
            ) : null}
          </div>
        </Notice>
      ) : run.rollback.needed && run.rollback.doneAt ? (
        <Notice tone="ok">{t('chaos.rolledBack', { instances: run.rollback.previous ?? 0, at: format.dateTime(run.rollback.doneAt), attempts: run.rollback.attempts })}</Notice>
      ) : null}

      {run.status === 'running' && plan.fault.type === 'manual' ? (
        <Notice tone="warn">
          <b>{t('chaos.manualNow')}</b>
          <div style={{ whiteSpace: 'pre-wrap', marginTop: 4 }}>{plan.fault.steps}</div>
        </Notice>
      ) : null}
      {run.status === 'recovering' && plan.fault.type === 'manual' && plan.fault.undo ? (
        <Notice tone="warn">
          <b>{t('chaos.manualUndo')}</b>
          <div style={{ whiteSpace: 'pre-wrap', marginTop: 4 }}>{plan.fault.undo}</div>
        </Notice>
      ) : null}

      <Panel
        title={t('chaos.run.summary')}
        icon="flask"
        actions={
          allowed('tests.chaos.stop') && live ? (
            <div className="row" style={{ gap: 6 }}>
              {run.status === 'running' ? (
                <ActionButton small variant="danger" icon="stop" action={() => stopRunAction(project.id, run.id)}>
                  {t('chaos.stop')}
                </ActionButton>
              ) : null}
              {run.status === 'recovering' && !rollbackStuck ? (
                <ActionButton small icon="check" action={() => finishRunAction(project.id, run.id)}>
                  {t('chaos.finishNow')}
                </ActionButton>
              ) : null}
            </div>
          ) : null
        }
      >
        <div className="stack">
          {run.status === 'completed' ? (
            <div className="row wrap" style={{ gap: 8 }}>
              <VerdictChip verdict={run.verdict} />
              {(detail.result?.reasons ?? []).map((reason) => (
                <span key={reason} className="small">
                  {t(reason as MessageKey)}
                </span>
              ))}
              {run.abortDetail ? <span className="mono xs muted">{run.abortDetail}</span> : null}
            </div>
          ) : run.abortDetail ? (
            <div className="mono xs muted">{run.abortDetail}</div>
          ) : null}
          <Kv
            items={[
              [t('chaos.field.target'), <Link key="target" href={`/p/${project.slug}/resources/${run.targetId}`}>{plan.targetName}</Link>],
              [t('chaos.field.duration'), t('chaos.minutes', { value: plan.durationMin })],
              [t('chaos.field.recovery'), t('chaos.minutes', { value: plan.recoveryMin })],
              [t('chaos.field.quiet'), plan.quietAlerts ? t('chaos.quietOn') : t('chaos.quietOff')],
              [t('chaos.affected'), plan.affected.length ? plan.affected.map((id) => names.get(id) ?? id).join(', ') : t('chaos.affectedNone')],
              [t('chaos.experiment'), <Link key="experiment" href={`/p/${project.slug}/tests?tab=chaos`}>{plan.experimentName}</Link>],
            ]}
          />
        </div>
      </Panel>

      {detail.expectations.length ? (
        <Panel title={t('chaos.field.expectations')} icon="check">
          <table className="table compact">
            <thead>
              <tr>
                <th>{t('chaos.condition')}</th>
                <th className="num">{t('chaos.worst')}</th>
                <th>{t('chaos.held')}</th>
              </tr>
            </thead>
            <tbody>
              {detail.expectations.map((item, index) => (
                <tr key={index}>
                  <td className="mono small">{describe(item.condition)}</td>
                  <td className="num">{compact(item.worst, format)}</td>
                  <td>{item.held === null ? <Chip tone="muted">{t('chaos.held.noData')}</Chip> : item.held ? <Chip tone="ok">{t('chaos.held.yes')}</Chip> : <Chip tone="crit">{t('chaos.held.no')}</Chip>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      ) : null}

      <Panel title={t('chaos.observations')} icon="activity">
        {!detail.observations.length ? (
          <div className="small muted">{t('chaos.noObservations')}</div>
        ) : (
          <div className="table-wrap">
            <table className="table compact">
              <thead>
                <tr>
                  <th>{t('chaos.metric')}</th>
                  <th className="num">{t('chaos.baseline')}</th>
                  <th className="num">{t('chaos.duringFault')}</th>
                  <th className="num">{t('chaos.change')}</th>
                  <th>{t('chaos.effect')}</th>
                  <th className="num">{t('chaos.col.recovery')}</th>
                </tr>
              </thead>
              <tbody>
                {ordered.map((item) => (
                  <tr key={seriesKey(item.resourceId, item.key)}>
                    <td>
                      {item.name}
                      <div className="mono xs muted">{item.key}</div>
                    </td>
                    <td className="num">
                      {compact(item.baseline, format)}
                      {item.baselineSpread !== null ? <div className="xs faint">± {compact(item.baselineSpread, format)}</div> : null}
                    </td>
                    <td className="num">
                      {compact(item.faultMean, format)}
                      {item.faultMin !== null && item.faultMax !== null ? (
                        <div className="xs faint">
                          {compact(item.faultMin, format)} – {compact(item.faultMax, format)}
                        </div>
                      ) : null}
                    </td>
                    <td className="num">{item.change === null ? '—' : `${item.change >= 0 ? '+' : ''}${format.percent(item.change, 1)}`}</td>
                    <td>{item.baseline === null ? <Chip tone="muted">{t('chaos.effect.noData')}</Chip> : item.affected ? <Chip tone="warn">{t('chaos.effect.moved')}</Chip> : <Chip tone="ok">{t('chaos.effect.steady')}</Chip>}</td>
                    <td className="num">{item.affected ? (item.recoverySec !== null ? format.duration(item.recoverySec) : <span className="faint">{t('chaos.notYet')}</span>) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="xs faint" style={{ marginTop: 8 }}>
          {t('chaos.observationsHint', { minutes: BASELINE_MIN })}
        </div>
      </Panel>

      {charted.length ? (
        <div className="grid cols-2 align-start">
          {charted.map((item) => {
            const key = seriesKey(item.resourceId, item.key);
            const lines: ChartLine[] = [
              ...plan.expectations.filter((condition) => seriesKey(condition.resourceId, condition.key) === key).map((condition) => ({ value: condition.value, label: t('chaos.line.expectation', { value: compact(condition.value, format) }), tone: 'warn' as const })),
              ...plan.guardrails.filter((condition) => seriesKey(condition.resourceId, condition.key) === key).map((condition) => ({ value: condition.value, label: t('chaos.line.guardrail', { value: compact(condition.value, format) }), tone: 'crit' as const })),
              ...(item.baseline !== null ? [{ value: item.baseline, label: t('chaos.line.baseline'), tone: 'accent' as const }] : []),
            ];
            return (
              <Panel key={key} title={`${item.name} · ${item.key}`} icon="activity">
                <AreaChart height={180} window={span} format={(value) => compact(value, format)} empty={t('chaos.chartEmpty')} series={[{ label: item.key, color: item.affected ? 'var(--warn)' : 'var(--accent)', points: detail.series[key] ?? [] }]} markers={markers} lines={lines} gapMs={Math.max(detail.bucketSec * 3000, 60_000)} />
              </Panel>
            );
          })}
        </div>
      ) : null}
      {ordered.length > CHARTS ? (
        <div>
          <button type="button" className="btn btn-sm" onClick={() => setAll(!all)}>
            {all ? t('chaos.chartsFewer') : t('chaos.chartsAll', { count: ordered.length })}
          </button>
        </div>
      ) : null}
    </div>
  );
}
