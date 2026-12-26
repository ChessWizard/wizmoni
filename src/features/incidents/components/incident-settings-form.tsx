'use client';

import { useState, useTransition } from 'react';
import type { IncidentSettings } from '@/core/incidents/settings';
import { useAllowed } from '@/features/access/components/access-provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { Segmented } from '@/shared/ui/interactive';
import { saveIncidentSettingsAction } from '../actions';

type NumberKey = 'groupWindowMin' | 'hops' | 'settleMin' | 'reopenMin' | 'deployGraceMin';
const LIMITS: Record<NumberKey, [number, number]> = { groupWindowMin: [1, 1440], hops: [0, 4], settleMin: [0, 1440], reopenMin: [0, 1440], deployGraceMin: [0, 240] };

export function IncidentSettingsForm({ projectId, initial, apiReady }: { projectId: string; initial: IncidentSettings; apiReady: boolean }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const [value, setValue] = useState<IncidentSettings>(initial);
  const [saved, setSaved] = useState<IncidentSettings>(initial);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, start] = useTransition();
  const dirty = JSON.stringify(value) !== JSON.stringify(saved);
  const set = <K extends keyof IncidentSettings>(key: K, next: IncidentSettings[K]) => {
    setResult(null);
    setValue((current) => ({ ...current, [key]: next }));
  };
  const number = (key: NumberKey, unit: 'min' | 'hops') => (
    <div className="field">
      <label htmlFor={`is-${key}`}>{t(`incidentSettings.${key}` as MessageKey)}</label>
      <div className="row" style={{ gap: 8 }}>
        <input
          id={`is-${key}`}
          className="input"
          style={{ maxWidth: 120 }}
          type="number"
          min={LIMITS[key][0]}
          max={LIMITS[key][1]}
          value={value[key]}
          disabled={!allowed('incidents.settings')}
          onChange={(event) => set(key, Math.max(LIMITS[key][0], Math.min(LIMITS[key][1], Math.round(Number(event.target.value) || 0))))}
        />
        <span className="small muted">{unit === 'min' ? (value[key] ? format.duration(value[key] * 60) : t('incidentSettings.off')) : t('incidentSettings.hopsUnit')}</span>
      </div>
      <span className="hint">{t(`incidentSettings.${key}Hint` as MessageKey)}</span>
    </div>
  );
  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!allowed('incidents.settings')) return;
        start(async () => {
          const response = await saveIncidentSettingsAction(projectId, value);
          if ('error' in response) setResult({ ok: false, message: t(response.error as MessageKey) });
          else {
            setSaved(value);
            setResult({ ok: true, message: t('incidentSettings.saved') });
          }
        });
      }}
    >
      <label className="check">
        <input type="checkbox" checked={value.enabled} disabled={!allowed('incidents.settings')} onChange={(event) => set('enabled', event.target.checked)} />
        <b>{t('incidentSettings.enabled')}</b>
      </label>
      <span className="hint">{t('incidentSettings.enabledHint')}</span>
      <div className="form-grid">
        <div className="field">
          <span className="label">{t('incidentSettings.minSeverity')}</span>
          <Segmented<'WARN' | 'CRIT'> value={value.minSeverity} onChange={(next) => allowed('incidents.settings') && set('minSeverity', next)} options={(['WARN', 'CRIT'] as const).map((item) => ({ value: item, label: `≥ ${t(`severity.${item}`)}` }))} />
          <span className="hint">{t('incidentSettings.minSeverityHint')}</span>
        </div>
        <div className="field">
          <span className="label">{t('incidentSettings.notifyPer')}</span>
          <Segmented<'incident' | 'finding'> value={value.notifyPer} onChange={(next) => allowed('incidents.settings') && set('notifyPer', next)} options={[{ value: 'incident', label: t('incidentSettings.notifyPer.incident') }, { value: 'finding', label: t('incidentSettings.notifyPer.finding') }]} />
          <span className="hint">{t(`incidentSettings.notifyPer.${value.notifyPer}Hint` as MessageKey)}</span>
        </div>
        {number('groupWindowMin', 'min')}
        {number('hops', 'hops')}
        {number('settleMin', 'min')}
        {number('reopenMin', 'min')}
        {number('deployGraceMin', 'min')}
        <div className="field">
          <span className="label">{t('incidentSettings.autoPostmortem')}</span>
          <Segmented<'off' | 'crit' | 'all'>
            value={value.autoPostmortem}
            onChange={(next) => allowed('incidents.settings') && set('autoPostmortem', next)}
            options={(['off', 'crit', 'all'] as const).map((item) => ({ value: item, label: t(`incidentSettings.autoPostmortem.${item}` as MessageKey) }))}
          />
          <span className="hint">{t(apiReady ? 'incidentSettings.autoPostmortemHint' : 'incidentSettings.autoPostmortemNoKey')}</span>
        </div>
      </div>
      {allowed('incidents.settings') ? (
        <div className="row">
          <button type="submit" className="btn btn-primary" disabled={pending || !dirty}>
            {pending ? <Icon name="refresh" size={14} className="spin" /> : <Icon name="check" size={14} />}
            {t('common.save')}
          </button>
          {result ? <span className={result.ok ? 'ok-text' : 'error-text'}>{result.message}</span> : null}
        </div>
      ) : (
        <div className="muted small">{t('common.readOnly')}</div>
      )}
    </form>
  );
}
