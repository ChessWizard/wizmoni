'use client';

import { Fragment, useEffect, useState, useTransition } from 'react';
import type { CheckStatus, WatchConfig, WatchResult } from '@/core/delivery/regression';
import { DEFAULT_WATCH, WATCH_RULES } from '@/core/delivery/regression';
import { formatPercent } from '@/core/format/units';
import { describeMetric } from '@/core/metrics/catalog';
import type { CheckView, WatchView } from '@/services/delivery/regression';
import type { Locale } from '@/shared/i18n/config';
import { NUMBER_LOCALE } from '@/shared/i18n/config';
import type { MessageKey } from '@/shared/i18n/translate';
import { translateDynamic } from '@/shared/i18n/translate';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { HelpTip } from '@/shared/ui/help-tip';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import type { Tone } from '@/shared/ui/primitives';
import { Chip, Notice, Panel } from '@/shared/ui/primitives';
import { regressionSettingsAction, saveRegressionSettingsAction } from '../regression-actions';

const STATUS_TONE: Record<CheckStatus, Tone> = { ok: 'ok', regressed: 'warn', nodata: 'muted', superseded: 'muted', suspect: 'info', recovered: 'ok', inconclusive: 'muted' };
const STATUS_ICON: Record<CheckStatus, IconName> = { ok: 'check', regressed: 'alert', nodata: 'info', superseded: 'info', suspect: 'clock', recovered: 'check', inconclusive: 'info' };

export function metricLabel(locale: Locale, key: string): string {
  const doc = describeMetric(key);
  const label = doc.id ? translateDynamic(locale, `metricDoc.${doc.id}`, undefined, key) : key;
  return doc.name ? `${label} · ${doc.name}` : label;
}

export function CheckChip({ status }: { status: CheckStatus | 'pending' }) {
  const t = useTranslator();
  if (status === 'pending') {
    return (
      <Chip tone="info">
        <Icon name="clock" size={12} />
        {t('delivery.watch.status.pending')}
      </Chip>
    );
  }
  return (
    <Chip tone={STATUS_TONE[status] ?? 'muted'}>
      <Icon name={STATUS_ICON[status] ?? 'info'} size={12} />
      {t(`delivery.watch.status.${status}` as MessageKey)}
    </Chip>
  );
}

export function ResultsTable({ results }: { results: WatchResult[] }) {
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  if (!results.length) return <p className="xs muted">{t('delivery.watch.noResults')}</p>;
  const confirmed = results.some((result) => typeof result.confirm === 'number');
  return (
    <div className="table-wrap">
      <table className="table compact delivery-results">
        <thead>
          <tr>
            <th>{t('delivery.watch.metric')}</th>
            <th className="right">{t('delivery.watch.before')}</th>
            <th className="right">{t('delivery.watch.after')}</th>
            {confirmed ? <th className="right">{t('delivery.watch.confirmColumn')}</th> : null}
            <th className="right">{t('delivery.watch.change')}</th>
            <th>{t('delivery.watch.verdict')}</th>
          </tr>
        </thead>
        <tbody>
          {results.map((result) => (
            <tr key={result.key}>
              <td className="small" title={result.key}>
                {metricLabel(locale, result.key)}
              </td>
              <td className="right num xs">{format.number(result.before, 2)}</td>
              <td className="right num xs">{format.number(result.after, 2)}</td>
              {confirmed ? <td className="right num xs">{typeof result.confirm === 'number' ? format.number(result.confirm, 2) : '—'}</td> : null}
              <td className={`right num xs${result.regressed ? ' warn-text' : ''}`}>{result.changePct === null ? '—' : `${result.changePct > 0 ? '+' : ''}${format.percent(result.changePct / 100)}`}</td>
              <td className="xs">
                {result.regressed ? (
                  <span className="warn-text">{t(result.worse === 'up' ? 'delivery.watch.worseUp' : 'delivery.watch.worseDown')}</span>
                ) : result.note ? (
                  <span className="muted" title={t(`delivery.watch.noteHelp.${result.note}` as MessageKey)}>
                    {t(`delivery.watch.note.${result.note}` as MessageKey)}
                  </span>
                ) : (
                  <span className="muted">{t('delivery.watch.within')}</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function changes(locale: Locale, check: CheckView): string {
  const list = check.results.filter((result) => result.regressed);
  const shown = (list.length ? list : check.results).slice(0, 3);
  return shown.map((result) => `${metricLabel(locale, result.key)} ${result.changePct === null ? '' : `${result.changePct > 0 ? '+' : ''}${formatPercent(result.changePct / 100, NUMBER_LOCALE[locale], 0)}`}`.trim()).join(' · ');
}

function NumberField({ id, label, hint, value, min, max, disabled, onChange }: { id: string; label: string; hint: string; value: number; min: number; max: number; disabled: boolean; onChange: (value: number) => void }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} className="input" type="number" inputMode="numeric" min={min} max={max} value={value} disabled={disabled} onChange={(event) => onChange(Math.min(max, Math.max(min, Math.round(Number(event.target.value) || 0))))} />
      <span className="xs muted">{hint}</span>
    </div>
  );
}

function WatchSettings({ projectId, initial, canConfigure, onClose, onSaved }: { projectId: string; initial: WatchConfig; canConfigure: boolean | null; onClose: () => void; onSaved: (config: WatchConfig) => void }) {
  const t = useTranslator();
  const locale = useLocale();
  const [config, setConfig] = useState<WatchConfig>(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const locked = canConfigure !== true;
  const rule = (id: string) => {
    const base = WATCH_RULES.find((item) => item.id === id)!;
    return config.rules[id] ?? { enabled: true, relativePct: Math.round(base.relative * 100), absolute: base.absolute };
  };
  const setRule = (id: string, patch: Partial<WatchConfig['rules'][string]>) => setConfig((current) => ({ ...current, rules: { ...current.rules, [id]: { ...rule(id), ...patch } } }));
  const save = () =>
    start(async () => {
      setError(null);
      const result = await saveRegressionSettingsAction(projectId, config);
      if ('error' in result) setError(result.error);
      else onSaved(result.config);
    });
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={t('delivery.watch.settings.title')}
      footer={
        <div className="row wrap" style={{ justifyContent: 'space-between', width: '100%' }}>
          <button type="button" className="btn btn-sm btn-ghost" disabled={locked || pending} onClick={() => setConfig(DEFAULT_WATCH)}>
            <Icon name="refresh" size={14} />
            {t('delivery.watch.settings.reset')}
          </button>
          <div className="row">
            <button type="button" className="btn btn-sm" onClick={onClose}>
              {t('common.cancel')}
            </button>
            <button type="button" className="btn btn-sm btn-primary" disabled={locked || pending} onClick={save}>
              <Icon name="check" size={14} />
              {t('common.save')}
            </button>
          </div>
        </div>
      }
    >
      <div className="stack">
        <p className="small muted">{t('delivery.watch.settings.lede')}</p>
        {canConfigure === false ? <Notice tone="info">{t('delivery.watch.settings.readOnly')}</Notice> : null}
        <label className="row" style={{ gap: 8 }}>
          <input type="checkbox" checked={config.enabled} disabled={locked} onChange={(event) => setConfig((current) => ({ ...current, enabled: event.target.checked }))} />
          <span className="small">{t('delivery.watch.settings.enabled')}</span>
        </label>
        <div className="form-grid">
          <NumberField id="watch-settle" label={t('delivery.watch.settings.settle')} hint={t('delivery.watch.settings.settleHint')} value={config.settleMin} min={0} max={60} disabled={locked} onChange={(value) => setConfig((current) => ({ ...current, settleMin: value }))} />
          <NumberField id="watch-window" label={t('delivery.watch.settings.window')} hint={t('delivery.watch.settings.windowHint')} value={config.windowMin} min={10} max={120} disabled={locked} onChange={(value) => setConfig((current) => ({ ...current, windowMin: value }))} />
          <NumberField id="watch-confirm" label={t('delivery.watch.settings.confirm')} hint={t('delivery.watch.settings.confirmHint')} value={config.confirmMin} min={0} max={120} disabled={locked} onChange={(value) => setConfig((current) => ({ ...current, confirmMin: value }))} />
          <NumberField id="watch-load" label={t('delivery.watch.settings.load')} hint={t('delivery.watch.settings.loadHint')} value={config.loadTolerancePct} min={10} max={500} disabled={locked} onChange={(value) => setConfig((current) => ({ ...current, loadTolerancePct: value }))} />
        </div>
        <h4>{t('delivery.watch.settings.metrics')}</h4>
        <p className="xs muted">{t('delivery.watch.settings.metricsHint')}</p>
        <div className="table-wrap">
          <table className="table compact">
            <thead>
              <tr>
                <th>{t('delivery.watch.metric')}</th>
                <th>{t('delivery.watch.settings.direction')}</th>
                <th className="right">{t('delivery.watch.settings.relative')}</th>
                <th className="right">{t('delivery.watch.settings.absolute')}</th>
              </tr>
            </thead>
            <tbody>
              {WATCH_RULES.map((item) => {
                const current = rule(item.id);
                return (
                  <tr key={item.id}>
                    <td className="small">
                      <label className="row" style={{ gap: 8 }}>
                        <input type="checkbox" checked={current.enabled} disabled={locked} onChange={(event) => setRule(item.id, { enabled: event.target.checked })} aria-label={metricLabel(locale, item.id)} />
                        <span>{metricLabel(locale, item.id)}</span>
                      </label>
                    </td>
                    <td className="xs muted">{t(item.worse === 'up' ? 'delivery.watch.settings.worseUp' : 'delivery.watch.settings.worseDown')}</td>
                    <td className="right">
                      <input className="input input-sm num" type="number" min={1} max={1000} value={current.relativePct} disabled={locked || !current.enabled} onChange={(event) => setRule(item.id, { relativePct: Math.min(1000, Math.max(1, Number(event.target.value) || 1)) })} aria-label={t('delivery.watch.settings.relative')} style={{ width: 84 }} />
                    </td>
                    <td className="right">
                      <input className="input input-sm num" type="number" min={0} step="any" value={current.absolute} disabled={locked || !current.enabled} onChange={(event) => setRule(item.id, { absolute: Math.max(0, Number(event.target.value) || 0) })} aria-label={t('delivery.watch.settings.absolute')} style={{ width: 96 }} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {error ? <div className="error-text small">{t(error as MessageKey)}</div> : null}
      </div>
    </Modal>
  );
}

export function RegressionPanel({ watch, openDeploy, onRun }: { watch: WatchView; openDeploy: string | null; onRun: (runId: string) => void }) {
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  const [open, setOpen] = useState<string | null>(openDeploy);
  const [settings, setSettings] = useState(false);
  const [config, setConfig] = useState<WatchConfig>(watch.config);
  const [access, setAccess] = useState<boolean | null>(null);
  const [, startSettings] = useTransition();

  const openSettings = () => {
    setSettings(true);
    startSettings(async () => {
      try {
        const result = await regressionSettingsAction(watch.projectId);
        setConfig(result.config);
        setAccess(result.canConfigure);
      } catch {
        setAccess(false);
      }
    });
  };

  useEffect(() => {
    if (!openDeploy) return;
    document.getElementById(`deploy-check-${openDeploy}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [openDeploy]);

  const title = (
    <span className="row" style={{ gap: 6 }}>
      {t('delivery.watch.title')}
      <HelpTip label={t('delivery.help.aria')}>{t('delivery.watch.help', { settle: config.settleMin, window: config.windowMin, confirm: config.confirmMin, load: config.loadTolerancePct })}</HelpTip>
    </span>
  );

  const actions = (
    <span className="row wrap xs muted" style={{ gap: 10 }}>
      {watch.checks.length || watch.pending.length ? (
        <>
          <span>{t('delivery.watch.countOk', { count: watch.counts.ok + watch.counts.recovered })}</span>
          <span className={watch.counts.regressed ? 'warn-text' : undefined}>{t('delivery.watch.countRegressed', { count: watch.counts.regressed })}</span>
          {watch.counts.suspect ? <span>{t('delivery.watch.countSuspect', { count: watch.counts.suspect })}</span> : null}
          {watch.pending.length ? <span>{t('delivery.watch.countPending', { count: watch.pending.length })}</span> : null}
        </>
      ) : null}
      <button type="button" className="btn btn-sm btn-ghost" onClick={openSettings}>
        <Icon name="settings" size={14} />
        {t('delivery.watch.settings.open')}
      </button>
    </span>
  );

  const dialog = settings ? (
    <WatchSettings
      key={access === null ? 'loading' : 'ready'}
      projectId={watch.projectId}
      initial={config}
      canConfigure={access}
      onClose={() => setSettings(false)}
      onSaved={(next) => {
        setConfig(next);
        setSettings(false);
      }}
    />
  ) : null;

  if (!watch.checks.length && !watch.pending.length) {
    return (
      <Panel title={title} icon="pulse" actions={actions}>
        <p className="small muted">{config.enabled ? t('delivery.watch.empty', { minutes: config.settleMin + config.windowMin }) : t('delivery.watch.disabled')}</p>
        {dialog}
      </Panel>
    );
  }

  return (
    <Panel title={title} icon="pulse" actions={actions}>
      {!config.enabled ? <Notice tone="info">{t('delivery.watch.disabled')}</Notice> : null}
      <div className="table-wrap">
        <table className="table compact">
          <thead>
            <tr>
              <th>{t('delivery.field.resource')}</th>
              <th>{t('delivery.watch.deploy')}</th>
              <th>{t('delivery.field.state')}</th>
              <th>{t('delivery.watch.changes')}</th>
              <th aria-label={t('delivery.field.actions')} />
            </tr>
          </thead>
          <tbody>
            {watch.pending.map((item) => (
              <tr key={item.deployId} id={`deploy-check-${item.deployId}`}>
                <td className="small">
                  <b>{item.resource}</b>
                </td>
                <td className="xs" title={format.dateTime(item.at)}>
                  {t('delivery.ago', { time: format.ago(item.at) })}
                </td>
                <td>
                  <CheckChip status="pending" />
                </td>
                <td className="xs muted">{t('delivery.watch.due', { time: format.dateTime(item.dueAt) })}</td>
                <td />
              </tr>
            ))}
            {watch.checks.map((check) => {
              const expanded = open === check.deployId;
              const summary =
                check.status === 'superseded'
                  ? t('delivery.watch.supersededText')
                  : check.status === 'suspect' && check.confirmAt
                    ? t('delivery.watch.suspectText', { time: format.dateTime(check.confirmAt), changes: changes(locale, check) })
                    : changes(locale, check) || t('delivery.watch.noResults');
              return (
                <Fragment key={check.id}>
                  <tr id={`deploy-check-${check.deployId}`} className={`clickable${expanded ? ' is-open' : ''}`} onClick={() => setOpen(expanded ? null : check.deployId)}>
                    <td className="small">
                      <b>{check.resource}</b>
                    </td>
                    <td className="xs">
                      <div className="stack" style={{ gap: 2 }}>
                        <span title={format.dateTime(check.at)}>{t('delivery.ago', { time: format.ago(check.at) })}</span>
                        <span className="faint mono">
                          {check.revision ? check.revision.slice(0, 7) : translateDynamic(locale, `deploy.source.${check.source}`, undefined, check.source)}
                          {check.author ? ` · ${check.author}` : ''}
                        </span>
                      </div>
                    </td>
                    <td>
                      <CheckChip status={check.status} />
                    </td>
                    <td className="xs muted delivery-title">{summary}</td>
                    <td className="right">
                      <Icon name={expanded ? 'down' : 'chevron'} size={14} />
                    </td>
                  </tr>
                  {expanded ? (
                    <tr className="delivery-check-detail">
                      <td colSpan={5}>
                        <div className="stack" style={{ gap: 8 }}>
                          <span className="xs muted">
                            {t('delivery.watch.windowText', { window: check.windowMin, settle: check.settleMin })}
                            {check.loadChangePct !== null ? ` · ${t('delivery.watch.loadText', { pct: `${check.loadChangePct > 0 ? '+' : ''}${format.number(check.loadChangePct, 0)}` })}` : ''}
                            {check.description ? ` · ${check.description}` : ''}
                          </span>
                          {check.status === 'inconclusive' ? <Notice tone="info">{t('delivery.watch.inconclusiveText')}</Notice> : null}
                          {check.status === 'recovered' ? <Notice tone="ok">{t('delivery.watch.recoveredText')}</Notice> : null}
                          <ResultsTable results={check.results} />
                          {check.pipelineRunId || check.link ? (
                            <span className="row wrap" style={{ gap: 8 }}>
                              {check.pipelineRunId ? (
                                <button type="button" className="btn btn-sm" onClick={() => onRun(check.pipelineRunId!)}>
                                  <Icon name="activity" size={14} />
                                  {t('delivery.watch.openRun')}
                                </button>
                              ) : null}
                              {check.link ? (
                                <a className="btn btn-sm btn-ghost" href={check.link} target="_blank" rel="noreferrer">
                                  <Icon name="external" size={14} />
                                  {t('delivery.watch.openLink')}
                                </a>
                              ) : null}
                            </span>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {dialog}
    </Panel>
  );
}
