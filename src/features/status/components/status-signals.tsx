'use client';

import { useId } from 'react';
import type { ComponentSource, SourceRef, StatusComponent } from '@/core/status/model';
import { COMPONENT_SOURCES, MAX_EXTRA_SOURCES, componentSources } from '@/core/status/model';
import type { ShowLevel, SignalSettings, SloMeaningSetting } from '@/core/status/signals';
import { MAX_WAIT_MIN, SHOW_LEVELS, SIGNAL_KINDS, SLO_MEANINGS, defaultSignals } from '@/core/status/signals';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { SelectBox } from '@/shared/ui/select-box';

export interface StatusSourcesView {
  checks: { id: string; name: string }[];
  slos: { id: string; name: string }[];
  resources: { id: string; name: string; kind: string }[];
}

export function optionsFor(type: ComponentSource, sources: StatusSourcesView): { id: string; name: string }[] {
  if (type === 'check') return sources.checks;
  if (type === 'slo') return sources.slos;
  return sources.resources;
}

function wholeNumber(value: string, fallback: number): number {
  if (value.trim() === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.round(parsed) : fallback;
}

function optionalNumber(value: string, whole: boolean): number | null {
  if (value.trim() === '') return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return null;
  return whole ? Math.round(parsed) : parsed;
}

function SourcePicker({ value, sources, readOnly, label, onChange }: { value: SourceRef; sources: StatusSourcesView; readOnly: boolean; label: string; onChange: (value: SourceRef) => void }) {
  const t = useTranslator();
  const options = optionsFor(value.type, sources);
  return (
    <>
      <SelectBox
        className="select status-source-type"
        aria-label={label}
        value={value.type}
        disabled={readOnly}
        onChange={(event) => {
          const type = event.target.value as ComponentSource;
          onChange({ type, id: optionsFor(type, sources)[0]?.id ?? '' });
        }}
      >
        {COMPONENT_SOURCES.map((type) => (
          <option key={type} value={type} disabled={!optionsFor(type, sources).length}>
            {t(`statusPage.source.${type}` as MessageKey)}
          </option>
        ))}
      </SelectBox>
      <SelectBox className="select status-source-id" aria-label={t(`statusPage.source.${value.type}` as MessageKey)} value={value.id} disabled={readOnly} onChange={(event) => onChange({ ...value, id: event.target.value })}>
        {!options.some((option) => option.id === value.id) ? <option value={value.id}>{t('statusPage.sourceMissing')}</option> : null}
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.name}
          </option>
        ))}
      </SelectBox>
    </>
  );
}

export function ExtraSourcesEditor({ component, sources, readOnly, onChange }: { component: StatusComponent; sources: StatusSourcesView; readOnly: boolean; onChange: (extra: SourceRef[]) => void }) {
  const t = useTranslator();
  const extra = component.extra;
  const first = COMPONENT_SOURCES.map((type) => ({ type, option: optionsFor(type, sources)[0] })).find((item) => item.option);
  return (
    <div className="field full">
      <label>{t('statusPage.extra.title')}</label>
      {extra.map((source, index) => (
        <div key={index} className="row status-extra-row">
          <SourcePicker
            value={source}
            sources={sources}
            readOnly={readOnly}
            label={t('statusPage.field.source')}
            onChange={(value) => onChange(extra.map((item, position) => (position === index ? value : item)))}
          />
          {!readOnly ? (
            <button type="button" className="icon-btn" title={t('common.remove')} aria-label={t('common.remove')} onClick={() => onChange(extra.filter((_, position) => position !== index))}>
              <Icon name="trash" size={14} />
            </button>
          ) : null}
        </div>
      ))}
      {!readOnly && extra.length < MAX_EXTRA_SOURCES ? (
        <div>
          <button type="button" className="btn btn-sm btn-ghost" disabled={!first} onClick={() => first?.option && onChange([...extra, { type: first.type, id: first.option.id }])}>
            <Icon name="plus" size={14} />
            {t('statusPage.extra.add')}
          </button>
        </div>
      ) : null}
      <span className="hint">{t('statusPage.extra.hint')}</span>
    </div>
  );
}

export function SignalSettingsEditor({ component, readOnly, onChange }: { component: StatusComponent; readOnly: boolean; onChange: (signals: SignalSettings) => void }) {
  const t = useTranslator();
  const id = useId();
  const signals = component.signals;
  const types = new Set(componentSources(component).map((source) => source.type));
  const set = (change: Partial<SignalSettings>) => onChange({ ...signals, ...change });
  return (
    <details className="column-details status-signal-details">
      <summary>
        {t('statusPage.signals.title')}
        <span className="faint status-signal-summary"> · {t('statusPage.signals.summary', { grace: signals.graceMin, recovery: signals.recoveryMin })}</span>
      </summary>
      <div className="stack">
        <div className="form-grid">
          <div className="field">
            <label htmlFor={`${id}-grace`}>{t('statusPage.signals.grace')}</label>
            <input
              id={`${id}-grace`}
              type="number"
              className="input"
              min={0}
              max={MAX_WAIT_MIN}
              step={1}
              value={signals.graceMin}
              disabled={readOnly}
              onChange={(event) => set({ graceMin: wholeNumber(event.target.value, 0) })}
            />
            <span className="hint">{t('statusPage.signals.graceHint')}</span>
          </div>
          <div className="field">
            <label htmlFor={`${id}-recovery`}>{t('statusPage.signals.recovery')}</label>
            <input
              id={`${id}-recovery`}
              type="number"
              className="input"
              min={0}
              max={MAX_WAIT_MIN}
              step={1}
              value={signals.recoveryMin}
              disabled={readOnly}
              onChange={(event) => set({ recoveryMin: wholeNumber(event.target.value, 0) })}
            />
            <span className="hint">{t('statusPage.signals.recoveryHint')}</span>
          </div>
        </div>
        <div className="field">
          <label>{t('statusPage.signals.show')}</label>
          <span className="hint">{t('statusPage.signals.showHint')}</span>
          <div className="status-show-list">
            {SIGNAL_KINDS.map((kind) => (
              <div key={kind} className="status-show-row">
                <div className="grow">
                  <b className="small">{t(`statusPage.signals.kind.${kind}` as MessageKey)}</b>
                  <div className="xs faint">{t(`statusPage.signals.kindHint.${kind}` as MessageKey)}</div>
                </div>
                <SelectBox
                  className="select"
                  aria-label={t(`statusPage.signals.kind.${kind}` as MessageKey)}
                  value={signals.show[kind]}
                  disabled={readOnly}
                  onChange={(event) => set({ show: { ...signals.show, [kind]: event.target.value as ShowLevel } })}
                >
                  {SHOW_LEVELS.map((level) => (
                    <option key={level} value={level}>
                      {level === 'hidden' ? t('statusPage.signals.hidden') : t(`statusPage.level.${level}` as MessageKey)}
                    </option>
                  ))}
                </SelectBox>
              </div>
            ))}
          </div>
        </div>
        {types.has('slo') ? (
          <div className="form-grid">
            <div className="field">
              <label htmlFor={`${id}-meaning`}>{t('statusPage.signals.meaningLabel')}</label>
              <SelectBox id={`${id}-meaning`} className="select" value={signals.meaning} disabled={readOnly} onChange={(event) => set({ meaning: event.target.value as SloMeaningSetting })}>
                {SLO_MEANINGS.map((meaning) => (
                  <option key={meaning} value={meaning}>
                    {t(`statusPage.signals.meaning.${meaning}` as MessageKey)}
                  </option>
                ))}
              </SelectBox>
              <span className="hint">{t('statusPage.signals.meaningHint')}</span>
            </div>
            <div className="field">
              <label htmlFor={`${id}-down`}>{t('statusPage.signals.downBelow')}</label>
              <input
                id={`${id}-down`}
                type="number"
                className="input"
                min={0}
                max={100}
                step="any"
                value={signals.downBelow}
                disabled={readOnly}
                onChange={(event) => set({ downBelow: optionalNumber(event.target.value, false) ?? 0 })}
              />
              <span className="hint">{t('statusPage.signals.downBelowHint')}</span>
            </div>
            <div className="field">
              <label htmlFor={`${id}-fast`}>{t('statusPage.signals.fastBurn')}</label>
              <input
                id={`${id}-fast`}
                type="number"
                className="input"
                min={1}
                max={1000}
                step="any"
                placeholder={t('statusPage.signals.ownValue')}
                value={signals.fastBurn ?? ''}
                disabled={readOnly}
                onChange={(event) => set({ fastBurn: optionalNumber(event.target.value, false) })}
              />
            </div>
            <div className="field">
              <label htmlFor={`${id}-slow`}>{t('statusPage.signals.slowBurn')}</label>
              <input
                id={`${id}-slow`}
                type="number"
                className="input"
                min={1}
                max={1000}
                step="any"
                placeholder={t('statusPage.signals.ownValue')}
                value={signals.slowBurn ?? ''}
                disabled={readOnly}
                onChange={(event) => set({ slowBurn: optionalNumber(event.target.value, false) })}
              />
            </div>
            <span className="hint full">{t('statusPage.signals.burnHint')}</span>
          </div>
        ) : null}
        {types.has('check') ? (
          <div className="field">
            <label htmlFor={`${id}-fail`}>{t('statusPage.signals.failAfter')}</label>
            <input
              id={`${id}-fail`}
              type="number"
              className="input"
              min={1}
              max={100}
              step={1}
              placeholder={t('statusPage.signals.ownValue')}
              value={signals.failAfter ?? ''}
              disabled={readOnly}
              onChange={(event) => set({ failAfter: optionalNumber(event.target.value, true) })}
            />
            <span className="hint">{t('statusPage.signals.failAfterHint')}</span>
          </div>
        ) : null}
        {!readOnly ? (
          <div>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => onChange(defaultSignals())}>
              <Icon name="refresh" size={14} />
              {t('statusPage.signals.reset')}
            </button>
          </div>
        ) : null}
      </div>
    </details>
  );
}
