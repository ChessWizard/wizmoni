'use client';

import { useState, useTransition } from 'react';
import { RETENTION_LIMITS, SUGGESTED_RETENTION } from '@/core/metrics/tiers';
import type { StorageStatus } from '@/services/metrics/maintenance';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { Chip, Notice, Panel } from '@/shared/ui/primitives';
import type { FormResult } from '../actions';
import { saveRetentionAction } from '../actions';
import { FormResultLine } from './form-result';

/** What the metric store holds per tier, how its jobs are doing, and how long each tier is kept. */
export function StoragePanel({
  status,
  retention,
  canConfigure,
}: {
  status: StorageStatus;
  retention: { rawDays: number; minuteDays: number; hourDays: number };
  canConfigure: boolean;
}) {
  const t = useTranslator();
  const format = useFormat();
  const [rawDays, setRawDays] = useState(retention.rawDays);
  const [minuteDays, setMinuteDays] = useState(retention.minuteDays);
  const [hourDays, setHourDays] = useState(retention.hourDays);
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  const total = status.tiers.reduce((sum, tier) => sum + tier.bytes, 0);
  const { rollup, retention: retentionJob } = status.jobs;

  return (
    <Panel title={t('storage.title')} icon="resources">
      <div className="stack">
        <p className="small muted">{t('storage.lede')}</p>
        <div className="row wrap">
          <Chip tone="accent">{status.engine === 'timescaledb' ? t('storage.engine.timescaledb') : t('storage.engine.postgres')}</Chip>
          <Chip>{t('storage.total', { size: format.bytes(total) })}</Chip>
        </div>
        {status.error ? <Notice tone="crit">{t('storage.error', { detail: status.error })}</Notice> : null}
        {status.notice ? <Notice tone="warn">{t('storage.notice', { detail: status.notice })}</Notice> : null}
        <div className="split">
          <div className="stack">
            {status.tiers.length ? (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>{t('storage.col.tier')}</th>
                      <th>{t('storage.col.kept')}</th>
                      <th className="num">{t('storage.col.rows')}</th>
                      <th className="num">{t('storage.col.size')}</th>
                      <th>{t('storage.col.oldest')}</th>
                      <th>{t('storage.col.newest')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {status.tiers.map((tier) => (
                      <tr key={tier.tier}>
                        <td>
                          <div style={{ fontWeight: 600 }}>{t(`storage.tier.${tier.tier}`)}</div>
                          <div className="xs faint">{t('storage.parts', { count: format.number(tier.parts) })}</div>
                        </td>
                        <td>{tier.retentionDays === 0 ? t('storage.forever') : t('storage.days', { days: format.number(tier.retentionDays) })}</td>
                        <td className="num">{format.compact(tier.rows)}</td>
                        <td className="num">{format.bytes(tier.bytes)}</td>
                        <td className="small">{tier.oldest ? format.dateTime(tier.oldest) : '—'}</td>
                        <td className="small">{tier.newest ? format.ago(tier.newest) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
            <div className="stack" style={{ gap: 4 }}>
              <span className="small muted">
                {status.watermarks['1m']
                  ? t('storage.rolledUp', { minute: format.dateTime(status.watermarks['1m']), hour: status.watermarks['1h'] ? format.dateTime(status.watermarks['1h']) : '—' })
                  : t('storage.rolledUpNone')}
              </span>
              {rollup ? (
                <span className={rollup.error ? 'error-text small' : 'small muted'}>
                  {rollup.error
                    ? t('storage.job.rollupFailed', { ago: format.ago(Date.parse(rollup.at)), detail: rollup.error })
                    : t('storage.job.rollup', { ago: format.ago(Date.parse(rollup.at)), ms: format.number(rollup.ms) })}
                </span>
              ) : null}
              {retentionJob ? (
                <span className={retentionJob.error ? 'error-text small' : 'small muted'}>
                  {retentionJob.error
                    ? t('storage.job.retentionFailed', { ago: format.ago(Date.parse(retentionJob.at)), detail: retentionJob.error })
                    : t('storage.job.retention', { ago: format.ago(Date.parse(retentionJob.at)), dropped: format.number(Number(retentionJob.dropped ?? 0)) })}
                </span>
              ) : null}
              {status.legacy?.finishedAt ? <span className="small muted">{t('storage.legacy', { rows: format.number(status.legacy.copied) })}</span> : null}
            </div>
          </div>
          <form
            className="form"
            onSubmit={(event) => {
              event.preventDefault();
              start(async () => setResult((await saveRetentionAction({ rawDays, minuteDays, hourDays })) ?? null));
            }}
          >
            <fieldset disabled={!canConfigure} style={{ border: 0, padding: 0, margin: 0 }}>
              <div className="form-grid">
                <RetentionField id="ret-raw" label={t('storage.rawDays')} hint={t('storage.rawDaysHint')} value={rawDays} limit={RETENTION_LIMITS.rawDays.max} suggested={SUGGESTED_RETENTION.rawDays} onChange={setRawDays} />
                <RetentionField id="ret-minute" label={t('storage.minuteDays')} hint={t('storage.minuteDaysHint')} value={minuteDays} limit={RETENTION_LIMITS.minuteDays.max} suggested={SUGGESTED_RETENTION.minuteDays} onChange={setMinuteDays} />
                <RetentionField id="ret-hour" label={t('storage.hourDays')} hint={t('storage.hourDaysHint')} value={hourDays} limit={RETENTION_LIMITS.hourDays.max} suggested={SUGGESTED_RETENTION.hourDays} onChange={setHourDays} />
              </div>
            </fieldset>
            <FormResultLine result={result} />
            {canConfigure ? (
              <div className="row">
                <button type="submit" className="btn btn-primary" disabled={pending}>
                  <Icon name="check" size={16} />
                  {t('common.save')}
                </button>
              </div>
            ) : null}
          </form>
        </div>
      </div>
    </Panel>
  );
}

/** Days one tier is kept, or forever (stored as 0); switching forever off starts from a suggested number of days. */
function RetentionField({ id, label, hint, value, limit, suggested, onChange }: { id: string; label: string; hint: string; value: number; limit: number; suggested: number; onChange: (days: number) => void }) {
  const t = useTranslator();
  const forever = value === 0;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="row wrap">
        <input
          id={id}
          className="input"
          style={{ maxWidth: 140 }}
          type="number"
          min={1}
          max={limit}
          value={forever ? '' : value}
          placeholder={forever ? '∞' : undefined}
          disabled={forever}
          onChange={(event) => onChange(Math.max(1, Number(event.target.value) || 1))}
        />
        <label className="check">
          <input type="checkbox" checked={forever} onChange={(event) => onChange(event.target.checked ? 0 : suggested)} />
          {t('storage.forever')}
        </label>
      </div>
      <span className="hint">{hint}</span>
    </div>
  );
}
