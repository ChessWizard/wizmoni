'use client';

import type { SloDetail } from '@/services/slo/manage';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import type { ChartMarker } from '@/shared/ui/charts';
import { AreaChart } from '@/shared/ui/charts';
import { Chip, Kv, Notice, Panel } from '@/shared/ui/primitives';
import { BudgetBar } from './shared';
import { burnTone, sloSummary } from './slos-view';

export function SloDetailView({ detail, markers }: { detail: SloDetail; markers: ChartMarker[] }) {
  const t = useTranslator();
  const format = useFormat();
  const windows: { key: 'h1' | 'm5' | 'h6' | 'm30'; label: string; threshold: number | null }[] = [
    { key: 'h1', label: t('slo.window.h1'), threshold: detail.alerting.fastBurn },
    { key: 'm5', label: t('slo.window.m5'), threshold: detail.alerting.fastBurn },
    { key: 'h6', label: t('slo.window.h6'), threshold: detail.alerting.slowBurn },
    { key: 'm30', label: t('slo.window.m30'), threshold: detail.alerting.slowBurn },
  ];
  const objective = detail.objective / 100;
  return (
    <div className="stack">
      {!detail.enabled ? <Notice tone="warn">{t('slo.disabledNotice')}</Notice> : null}
      {detail.firing.length ? (
        <Notice tone={detail.firing.includes('slo.fastBurn') ? 'crit' : 'warn'}>
          {detail.firing.map((rule) => t(`rule.${rule}.title` as MessageKey)).join(' · ')}
        </Notice>
      ) : null}
      <div className="grid cols-2">
        <Panel title={t('slo.budget')} icon="gauge">
          <div className="stack" style={{ gap: 10 }}>
            <div className="row spread">
              <span>
                <span className="eyebrow">{t('slo.sli')}</span> <b className="num">{detail.sli === null ? '—' : format.percent(detail.sli, 3)}</b>
              </span>
              <span>
                <span className="eyebrow">{t('slo.remaining')}</span> <b className="num">{detail.remaining === null ? '—' : format.percent(detail.remaining, 1)}</b>
              </span>
            </div>
            <BudgetBar remaining={detail.remaining} />
            <Kv
              items={[
                [t('slo.field.objective'), `${format.percent(detail.objective / 100, 3)} · ${t('slo.days', { n: detail.windowDays })}`],
                [t('slo.consumed'), detail.total > 0 ? sloSummary(detail, t, format) : t('slo.noData')],
                [t('slo.exhaustion'), detail.hoursLeft === null ? t('slo.notExhausting') : t('slo.exhaustsIn', { hours: format.number(detail.hoursLeft, 1) })],
                [t('slo.evaluatedUntil'), detail.evaluatedUntil ? format.dateTime(detail.evaluatedUntil) : '—'],
              ]}
            />
          </div>
        </Panel>
        <Panel title={t('slo.burnRates')} icon="zap">
          <p className="xs muted">{t('slo.burnHint')}</p>
          <div className="table-wrap">
            <table className="table compact">
              <thead>
                <tr>
                  <th>{t('slo.window')}</th>
                  <th>{t('slo.burn')}</th>
                  <th>{t('slo.threshold')}</th>
                </tr>
              </thead>
              <tbody>
                {windows.map((window) => {
                  const burn = detail.burn[window.key];
                  return (
                    <tr key={window.key}>
                      <td>{window.label}</td>
                      <td>
                        <Chip tone={burnTone(burn, window.threshold)}>{burn === null ? '—' : `${format.number(burn, 2)}×`}</Chip>
                      </td>
                      <td className="muted">{window.threshold === null ? t('slo.alertOff') : `${format.number(window.threshold, 1)}×`}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="xs faint">{t('slo.alertRule')}</p>
        </Panel>
      </div>
      <Panel title={t('slo.burndown')} icon="activity">
        <AreaChart
          series={[{ label: t('slo.remaining'), color: 'var(--chart-1)', points: detail.daily.filter((day) => day.remaining !== null).map((day) => ({ at: day.at, value: Math.max(0, (day.remaining ?? 0) * 100) })) }]}
          format={(value) => format.percent(value / 100, 0)}
          empty={t('slo.noData')}
          maxValue={100}
          markers={markers}
        />
      </Panel>
      <Panel title={t('slo.hourly')} icon="pulse">
        <AreaChart
          series={[
            { label: t('slo.sli'), color: 'var(--chart-2)', points: detail.hourly.filter((hour) => hour.sli !== null).map((hour) => ({ at: hour.at, value: (hour.sli ?? 0) * 100 })) },
            { label: t('slo.field.objective'), color: 'var(--chart-4)', points: detail.hourly.length ? [detail.hourly[0], detail.hourly[detail.hourly.length - 1]].map((hour) => ({ at: hour.at, value: objective * 100 })) : [] },
          ]}
          format={(value) => format.percent(value / 100, 2)}
          empty={t('slo.noData')}
          maxValue={100}
          gapMs={2 * 3_600_000}
          markers={markers}
        />
      </Panel>
      {detail.description ? (
        <Panel title={t('slo.field.description')}>
          <p className="small">{detail.description}</p>
        </Panel>
      ) : null}
    </div>
  );
}
