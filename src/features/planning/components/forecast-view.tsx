'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { AssessmentItem } from '@/core/claude/assessment';
import type { ForecastStatus } from '@/core/planning/forecast';
import { DAY_MS } from '@/core/planning/forecast';
import { useAllowed } from '@/features/access/components/access-provider';
import type { ForecastReport, ForecastRow } from '@/services/planning/forecast';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { AreaChart } from '@/shared/ui/charts';
import { ActionButton } from '@/shared/ui/interactive';
import { Chip, Empty, Kv, Notice, Panel } from '@/shared/ui/primitives';
import { ResourceMark } from '@/shared/ui/tech-logos';
import { ClaudeAssessment, ClaudeNote, useAssessmentItems } from '@/features/insights/components/claude-assessment';
import { SourceTag } from '@/features/insights/components/claude-parts';
import { savePlanningSettingsAction } from '../actions';
import { metricLabel, useUnitValue, useWhen } from './shared';

const STATUS_TONE: Record<ForecastStatus, 'crit' | 'warn' | 'ok' | 'muted'> = { crit: 'crit', warn: 'warn', ok: 'ok', none: 'muted' };

function ForecastChart({ row, now }: { row: ForecastRow; now: number }) {
  const t = useTranslator();
  const value = useUnitValue();
  return (
    <AreaChart
      height={240}
      format={(input) => value(row.unit, input)}
      empty={t('forecast.chart.empty')}
      series={[
        { label: t('forecast.chart.history'), color: 'var(--accent)', points: row.history },
        { label: t('forecast.chart.forecast'), color: 'var(--accent-2, var(--accent))', points: row.forecast.map((point) => ({ at: point.at, value: point.mean })), dashed: true, fill: false },
      ]}
      bands={[{ label: t('forecast.chart.band'), color: 'var(--accent)', points: row.forecast }]}
      lines={[
        ...(row.limit !== null ? [{ value: row.limit, label: t('forecast.chart.limit', { value: value(row.unit, row.limit) }), tone: 'crit' as const }] : []),
        ...(row.target !== null ? [{ value: row.target, label: t('forecast.chart.target', { value: value(row.unit, row.target) }), tone: 'warn' as const }] : []),
      ]}
      markers={[{ at: now, label: t('forecast.chart.now') }]}
    />
  );
}

function Detail({ row, now, claude }: { row: ForecastRow; now: number; claude?: AssessmentItem }) {
  const t = useTranslator();
  const format = useFormat();
  const value = useUnitValue();
  const when = useWhen();
  const share = row.limit && row.current !== null ? row.current / row.limit : null;
  return (
    <Panel title={`${row.resourceName} · ${metricLabel(t, row.key)}`} icon="activity">
      <ForecastChart row={row} now={now} />
      <div className="grid cols-2 align-start" style={{ marginTop: 12 }}>
        <Kv
          items={[
            [t('forecast.col.now'), `${value(row.unit, row.current)}${share !== null ? ` · ${format.percent(share, 0)}` : ''}`],
            [t('forecast.col.limit'), row.limit === null ? t('forecast.noLimit') : `${value(row.unit, row.limit)} · ${t(`forecast.limitSource.${row.limitSource ?? 'const'}` as MessageKey)}`],
            [t('forecast.col.growth'), `${value(row.unit, row.growthPerWeek)} ${t('forecast.perWeek')}${row.growthPct !== null ? ` (${row.growthPct >= 0 ? '+' : ''}${format.percent(row.growthPct, 1)})` : ''}`],
            [t('forecast.col.season'), t(`forecast.season.${row.seasonality}` as MessageKey)],
          ]}
        />
        <Kv
          items={[
            [t('forecast.col.target'), row.toTarget ? when(row.toTarget.expectedAt, now, row.toTarget) : '—'],
            [t('forecast.col.full'), row.toLimit ? when(row.toLimit.expectedAt, now, row.toLimit) : '—'],
            [t('forecast.col.earliest'), row.toLimit?.earliestAt ? when(row.toLimit.earliestAt, now) : '—'],
            [t('forecast.col.confidence'), `${t(`forecast.confidence.${row.confidence}` as MessageKey)}${row.error !== null ? ` · ${t('forecast.error', { value: format.percent(row.error, 0) })}` : ''} · ${t('forecast.span', { days: format.number(row.spanDays, 1) })}`],
          ]}
        />
      </div>
      {claude ? (
        <div className="claude-detail">
          <ClaudeNote item={claude} />
          <div className="small muted analysis-text">{claude.detail}</div>
        </div>
      ) : null}
      <div className="xs faint" style={{ marginTop: 8 }}>
        {t('forecast.howRead')}
      </div>
    </Panel>
  );
}

function Settings({ project, report }: { project: { id: string }; report: ForecastReport }) {
  const t = useTranslator();
  const [alerts, setAlerts] = useState(report.settings.forecastAlerts);
  const [warnDays, setWarnDays] = useState(String(report.settings.warnDays));
  const [critDays, setCritDays] = useState(String(report.settings.critDays));
  const [message, setMessage] = useState<string | null>(null);
  return (
    <Panel title={t('forecast.settings')} icon="bell">
      <div className="stack">
        <label className="check">
          <input type="checkbox" checked={alerts} onChange={(event) => setAlerts(event.target.checked)} />
          {t('forecast.settings.alerts')}
        </label>
        <div className="row wrap" style={{ gap: 12 }}>
          <label className="field">
            <span className="label">{t('forecast.settings.warnDays')}</span>
            <input className="input input-sm" style={{ width: 90 }} type="number" min={1} max={90} value={warnDays} onChange={(event) => setWarnDays(event.target.value)} />
          </label>
          <label className="field">
            <span className="label">{t('forecast.settings.critDays')}</span>
            <input className="input input-sm" style={{ width: 90 }} type="number" min={1} max={90} value={critDays} onChange={(event) => setCritDays(event.target.value)} />
          </label>
        </div>
        <span className="hint">{t('forecast.settings.hint')}</span>
        {message ? <Notice tone="crit">{t(message as MessageKey)}</Notice> : null}
        <div>
          <ActionButton
            variant="primary"
            small
            action={async () => {
              const result = await savePlanningSettingsAction(project.id, { forecastAlerts: alerts, warnDays: Number(warnDays), critDays: Number(critDays) });
              setMessage('error' in result ? result.error : null);
            }}
          >
            {t('common.save')}
          </ActionButton>
        </div>
      </div>
    </Panel>
  );
}

export function ForecastView({ project, report }: { project: { id: string; slug: string }; report: ForecastReport }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const value = useUnitValue();
  const when = useWhen();
  const now = report.at;
  const [selected, setSelected] = useState<string | null>(report.rows[0]?.id ?? null);
  const row = report.rows.find((item) => item.id === selected) ?? report.rows[0] ?? null;
  const soon = report.rows.filter((item) => item.status === 'crit' || item.status === 'warn');
  const fastest = [...report.rows].filter((item) => item.growthPct !== null && item.growthPct > 0 && item.confidence !== 'low').sort((a, b) => (b.growthPct ?? 0) - (a.growthPct ?? 0))[0] ?? null;
  const seasonal = report.rows.filter((item) => item.seasonality !== 'none').length;
  const claude = useAssessmentItems(project.id, 'forecast');
  const measuredAt = report.rows.reduce((latest, item) => Math.max(latest, item.history[item.history.length - 1]?.at ?? 0), 0);
  const refLabel = (ref: string) => {
    const match = report.rows.find((item) => item.id === ref);
    return match ? `${match.resourceName} · ${metricLabel(t, match.key)}` : null;
  };

  if (!report.rows.length)
    return (
      <div className="stack-lg">
        <Panel>
          <Empty title={t('forecast.empty')} body={t('forecast.emptyBody')} />
        </Panel>
        {report.short.length ? <Notice tone="info">{t('forecast.shortList', { list: report.short.map((item) => `${item.name} · ${metricLabel(t, item.key)} (${format.number(item.days, 1)} d)`).join(', ') })}</Notice> : null}
        {allowed('planning.settings') ? <Settings project={project} report={report} /> : null}
      </div>
    );

  return (
    <div className="stack-lg">
      <div className="grid cols-4">
        <div className="panel tile">
          <div className="tile-label">{t('forecast.tile.soon', { days: report.settings.warnDays })}</div>
          <div className="tile-value">{soon.length}</div>
          <div className="tile-sub">{t('forecast.tile.soonSub', { crit: soon.filter((item) => item.status === 'crit').length, days: report.settings.critDays })}</div>
        </div>
        <div className="panel tile">
          <div className="tile-label">{t('forecast.tile.fastest')}</div>
          <div className="tile-value small">{fastest ? fastest.resourceName : '—'}</div>
          <div className="tile-sub">{fastest ? `${metricLabel(t, fastest.key)} · +${format.percent(fastest.growthPct ?? 0, 1)} ${t('forecast.perWeek')}` : t('forecast.tile.fastestNone')}</div>
        </div>
        <div className="panel tile">
          <div className="tile-label">{t('forecast.tile.season')}</div>
          <div className="tile-value">{seasonal}</div>
          <div className="tile-sub">{t('forecast.tile.seasonSub', { total: report.rows.length })}</div>
        </div>
        <div className="panel tile">
          <div className="tile-label">{t('forecast.tile.target')}</div>
          <div className="tile-value">{format.percent(report.targetUtilization, 0)}</div>
          <div className="tile-sub">{t('forecast.tile.targetSub')}</div>
        </div>
      </div>

      <Panel title={t('forecast.title')} icon="activity">
        <div className="table-wrap">
          <table className="table compact">
            <thead>
              <tr>
                <th>{t('forecast.col.resource')}</th>
                <th className="num">{t('forecast.col.now')}</th>
                <th className="num">{t('forecast.col.growth')}</th>
                <th>{t('forecast.col.target')}</th>
                <th>{t('forecast.col.full')}</th>
                <th>{t('forecast.col.confidence')}</th>
              </tr>
            </thead>
            <tbody>
              {report.rows.map((item) => (
                <tr key={item.id} className={item.id === row?.id ? 'selected' : undefined} onClick={() => setSelected(item.id)} style={{ cursor: 'pointer' }}>
                  <td>
                    <span className="row" style={{ gap: 6 }}>
                      <ResourceMark kind={item.kind} platform={null} size={13} />
                      <Link href={`/p/${project.slug}/resources/${item.resourceId}`} onClick={(event) => event.stopPropagation()}>
                        {item.resourceName}
                      </Link>
                      <Chip tone={STATUS_TONE[item.status]}>{t(`forecast.status.${item.status}` as MessageKey)}</Chip>
                    </span>
                    <div className="xs muted">{metricLabel(t, item.key)}</div>
                  </td>
                  <td className="num">
                    {value(item.unit, item.current)}
                    {item.limit !== null && item.current !== null ? <div className="xs faint">{format.percent(item.current / item.limit, 0)}</div> : null}
                  </td>
                  <td className="num">{item.growthPct === null ? '—' : `${item.growthPct >= 0 ? '+' : ''}${format.percent(item.growthPct, 1)}`}</td>
                  <td className="small">{item.toTarget ? when(item.toTarget.expectedAt, now, item.toTarget) : <span className="faint">{t('forecast.noLimit')}</span>}</td>
                  <td className="small">
                    {item.toLimit ? when(item.toLimit.expectedAt, now, item.toLimit) : <span className="faint">{t('forecast.noLimit')}</span>}
                    {item.toLimit?.earliestAt && item.toLimit.earliestAt !== item.toLimit.expectedAt && !item.toLimit.already ? <div className="xs faint">{t('forecast.earliest', { days: format.number(Math.max(0, (item.toLimit.earliestAt - now) / DAY_MS), 1) })}</div> : null}
                    <ClaudeNote item={claude.items.get(item.id)} />
                  </td>
                  <td className="small">
                    {t(`forecast.confidence.${item.confidence}` as MessageKey)}
                    <div className="xs faint">{t(`forecast.season.${item.seasonality}` as MessageKey)}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {report.short.length ? (
          <div className="xs faint" style={{ marginTop: 8 }}>
            {t('forecast.shortList', { list: report.short.map((item) => `${item.name} · ${metricLabel(t, item.key)} (${format.number(item.days, 1)} d)`).join(', ') })}
          </div>
        ) : null}
        <div className="source-legend" style={{ marginTop: 8 }}>
          <span className="eyebrow">{t('source.legend')}</span>
          {measuredAt ? <SourceTag kind="measured" at={measuredAt} /> : null}
          <SourceTag kind="computed" at={report.at} />
          {claude.at ? <SourceTag kind="claude" at={claude.at} /> : null}
        </div>
      </Panel>

      {row ? <Detail row={row} now={now} claude={claude.items.get(row.id)} /> : null}

      <ClaudeAssessment projectId={project.id} slug={project.slug} analysis="forecast" refLabel={refLabel} computedAt={report.at} />

      <div className="grid cols-2 align-start">
        <Panel title={t('forecast.how')} icon="info">
          <ul className="plan-steps">
            <li>{t('forecast.how.1')}</li>
            <li>{t('forecast.how.2')}</li>
            <li>{t('forecast.how.3')}</li>
            <li>{t('forecast.how.4')}</li>
          </ul>
        </Panel>
        {allowed('planning.settings') ? <Settings project={project} report={report} /> : null}
      </div>
    </div>
  );
}
