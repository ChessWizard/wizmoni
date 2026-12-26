'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { UNASSIGNED } from '@/core/costs/query';
import type { CostSettings } from '@/core/costs/settings';
import type { UnitRange, UnitShare } from '@/core/costs/unit';
import { monthlyAt, UNIT_PER, UNIT_RANGES } from '@/core/costs/unit';
import { parseVolume } from '@/core/planning/volume';
import { useAllowed } from '@/features/access/components/access-provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { translateDynamic } from '@/shared/i18n/translate';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { AreaChart } from '@/shared/ui/charts';
import { Icon } from '@/shared/ui/icons';
import { Segmented } from '@/shared/ui/interactive';
import { Chip, Empty, Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import type { UnitCostReport } from '@/services/costs/unit';
import type { CostResult } from '../actions';
import { saveCostSettingsAction } from '../actions';
import { useMoney } from './costs-screen';

function unitMoney(value: number | null, currency: string, locale: string): string {
  if (value === null) return '—';
  const digits = Math.abs(value) >= 1 ? 2 : Math.abs(value) >= 0.01 ? 4 : 6;
  return new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
}

function ShareTable({ title, rows, currency, slug }: { title: string; rows: UnitShare[]; currency: string; slug: string }) {
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  const money = useMoney(currency);
  if (!rows.length) return null;
  return (
    <Panel title={title} icon="columns">
      <div className="table-wrap">
        <table className="table compact costs-table">
          <thead>
            <tr>
              <th>{title}</th>
              <th className="num">{t('costs.unit.col.cost')}</th>
              <th className="num">{t('costs.unit.col.unit')}</th>
              <th className="hide-sm">{t('costs.col.share')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 30).map((row) => (
              <tr key={row.key}>
                <td>
                  {row.resourceId ? (
                    <Link href={`/p/${slug}/resources/${row.resourceId}/costs`} className="truncate">
                      {row.label}
                    </Link>
                  ) : (
                    <span className="truncate">{row.key === UNASSIGNED ? t('costs.unassigned') : row.label}</span>
                  )}
                  {row.kind ? <span className="xs faint"> · {translateDynamic(locale, `kind.${row.kind}`, undefined, row.kind)}</span> : null}
                </td>
                <td className="num">{money.full(row.cost)}</td>
                <td className="num">{unitMoney(row.unit, currency, locale)}</td>
                <td className="hide-sm" style={{ minWidth: 110 }}>
                  <span className="share-bar" aria-hidden="true">
                    <span style={{ width: `${Math.max(1, row.share * 100)}%` }} />
                  </span>
                  <span className="xs faint">{format.percent(row.share, 1)}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

export function UnitView({ projectId, slug, report, settings }: { projectId: string; slug: string; report: UnitCostReport; settings: CostSettings }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  const router = useRouter();
  const money = useMoney(report.currency);
  const [pending, start] = useTransition();
  const [result, setResult] = useState<CostResult | null>(null);
  const [volumeText, setVolumeText] = useState('50M');
  const target = parseVolume(volumeText);
  const unit = report.current.unit;
  const sourceValue = report.source && !report.source.auto ? `${report.source.resourceId}|${report.source.key}` : '';
  const at = (day: string) => Date.parse(`${day}T12:00:00Z`);
  const points = report.days.filter((day) => day.unit !== null).map((day) => ({ at: at(day.day), value: day.unit ?? 0 }));
  const change = report.change;
  const keyLabel = (key: string) => t(`costs.unit.key.${key}` as MessageKey);

  const chooseSource = (value: string) =>
    start(async () => {
      const [resourceId, key] = value.split('|');
      const outcome = await saveCostSettingsAction(projectId, { volume: value ? ({ resourceId, key } as NonNullable<CostSettings['volume']>) : null, anomalyAlerts: settings.anomalyAlerts, idleDays: settings.idleDays });
      setResult(outcome);
      router.refresh();
    });

  return (
    <div className="stack-lg">
      <Panel title={t('costs.unit.title')} icon="gauge">
        <p className="small muted">{t('costs.unit.lede', { per: format.number(UNIT_PER) })}</p>
        <div className="costs-controls">
          <div className="field">
            <span className="label">{t('costs.range')}</span>
            <Segmented<UnitRange> value={report.range} onChange={(range) => router.push(`/p/${slug}/costs?tab=unit&range=${range}`)} options={UNIT_RANGES.map((value) => ({ value, label: t(`costs.range.${value}`) }))} />
          </div>
          <div className="field costs-resources">
            <label htmlFor="unit-source">{t('costs.unit.source')}</label>
            <SelectBox id="unit-source" className="select" value={sourceValue} disabled={!allowed('costs.settings') || pending} onChange={(event) => chooseSource(event.target.value)}>
              <option value="">{report.source?.auto ? t('costs.unit.auto', { name: report.source.name, metric: keyLabel(report.source.key) }) : t('costs.unit.autoNone')}</option>
              {report.options.map((option) => (
                <option key={`${option.resourceId}|${option.key}`} value={`${option.resourceId}|${option.key}`}>
                  {`${option.name} · ${keyLabel(option.key)}`}
                </option>
              ))}
            </SelectBox>
            <span className="hint">{t('costs.unit.sourceHint')}</span>
          </div>
        </div>
        <ResultInline result={result} />
      </Panel>

      {!report.options.length ? <Notice tone="warn">{t('costs.unit.noOptions')}</Notice> : null}
      {!report.hasCosts ? <Notice tone="warn">{t('costs.unit.noCosts')}</Notice> : null}
      {report.otherCurrencies.length ? <Notice tone="warn">{t('costs.otherCurrencies', { list: report.otherCurrencies.join(', ') })}</Notice> : null}

      <div className="grid cols-4">
        <div className="panel tile">
          <div className="tile-label">{t('costs.unit.tile.unit', { per: format.number(UNIT_PER) })}</div>
          <div className="tile-value">{unitMoney(unit, report.currency, locale)}</div>
          <div className="tile-sub row" style={{ gap: 6 }}>
            {change === null ? <span className="faint xs">—</span> : <Chip tone={change > 0.05 ? 'warn' : change < -0.05 ? 'ok' : 'muted'}>{`${change > 0 ? '+' : ''}${format.percent(change, 0)}`}</Chip>}
            <span>{t('costs.unit.tile.previous', { value: unitMoney(report.previous.unit, report.currency, locale) })}</span>
          </div>
        </div>
        <div className="panel tile">
          <div className="tile-label">{t('costs.unit.tile.volume')}</div>
          <div className="tile-value">{report.current.perDay === null ? '—' : format.compact(report.current.perDay)}</div>
          <div className="tile-sub">{report.source ? `${report.source.name} · ${keyLabel(report.source.key)}` : t('costs.unit.autoNone')}</div>
        </div>
        <div className="panel tile">
          <div className="tile-label">{t('costs.unit.tile.cost')}</div>
          <div className="tile-value">{money.short(report.current.cost)}</div>
          <div className="tile-sub">{t('costs.unit.tile.messages', { value: format.compact(report.current.volume) })}</div>
        </div>
        <div className="panel tile">
          <div className="tile-label">{t('costs.unit.tile.days')}</div>
          <div className="tile-value">
            {report.current.days}
            <small>/ {report.days.length}</small>
          </div>
          <div className="tile-sub">{t('costs.unit.tile.through', { from: report.from, to: report.to })}</div>
        </div>
      </div>

      <Panel title={t('costs.unit.trend')} icon="activity" actions={<span className="xs faint">{t('costs.unit.timeZone', { zone: report.timeZone })}</span>}>
        {points.length ? (
          <AreaChart height={200} format={(value) => unitMoney(value, report.currency, locale)} empty={t('costs.unit.noDays')} series={[{ label: t('costs.unit.series', { per: format.number(UNIT_PER) }), color: 'var(--chart-2)', points }]} />
        ) : (
          <Empty title={t('costs.unit.noDays')} body={t('costs.unit.noDaysBody')} />
        )}
      </Panel>

      <Panel title={t('costs.unit.projection')} icon="rocket">
        <div className="costs-controls">
          <div className="field">
            <label htmlFor="unit-volume">{t('costs.unit.dailyVolume')}</label>
            <input id="unit-volume" className="input mono" value={volumeText} onChange={(event) => setVolumeText(event.target.value)} />
            <span className="hint">{target === null ? t('costs.unit.volumeInvalid') : t('costs.unit.volumeParsed', { value: format.number(target) })}</span>
          </div>
          <div className="field">
            <span className="label">{t('costs.unit.monthlyAt', { volume: target === null ? '—' : format.compact(target) })}</span>
            <div className="tile-value small">{unit !== null && target !== null ? money.full(monthlyAt(unit, target)) : '—'}</div>
          </div>
          <div className="field">
            <span className="label">{t('costs.unit.monthlyToday')}</span>
            <div className="tile-value small">{unit !== null && report.current.perDay !== null ? money.full(monthlyAt(unit, report.current.perDay)) : '—'}</div>
          </div>
        </div>
        <p className="xs faint" style={{ marginTop: 8 }}>
          {t('costs.unit.projectionNote')}
        </p>
      </Panel>

      <div className="grid cols-2 align-start">
        <ShareTable title={t('costs.group.resource')} rows={report.resources} currency={report.currency} slug={slug} />
        <ShareTable title={t('costs.group.service')} rows={report.services} currency={report.currency} slug={slug} />
      </div>

      <Panel title={t('costs.unit.days')} icon="calendar">
        <div className="table-wrap">
          <table className="table compact">
            <thead>
              <tr>
                <th>{t('costs.unit.col.day')}</th>
                <th className="num">{t('costs.unit.col.cost')}</th>
                <th className="num">{t('costs.unit.col.volume')}</th>
                <th className="num">{t('costs.unit.col.unit')}</th>
                <th>{t('costs.unit.col.note')}</th>
              </tr>
            </thead>
            <tbody>
              {[...report.days].reverse().map((day) => (
                <tr key={day.day}>
                  <td className="mono small">{day.day}</td>
                  <td className="num">{day.cost === null ? '—' : money.full(day.cost)}</td>
                  <td className="num">{day.volume === null ? '—' : format.number(day.volume)}</td>
                  <td className="num">{unitMoney(day.unit, report.currency, locale)}</td>
                  <td className="xs faint">{day.counted ? '' : day.cost === null ? t('costs.unit.skip.cost') : t('costs.unit.skip.volume')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="row" style={{ marginTop: 8 }}>
          <Icon name="info" size={14} />
          <span className="xs faint">{t('costs.unit.countRule')}</span>
        </div>
      </Panel>
    </div>
  );
}

function ResultInline({ result }: { result: CostResult | null }) {
  const t = useTranslator();
  if (!result) return null;
  const failed = 'error' in result;
  return <div className={failed ? 'error-text small' : 'ok-text small'}>{t((failed ? result.error : result.ok) as MessageKey)}</div>;
}
