'use client';

import { useState, useTransition } from 'react';
import type { LogAlert } from '@/core/logmetrics/model';
import { LOG_METRIC_INTERVALS } from '@/core/logmetrics/model';
import type { LogLevelFilter } from '@/core/logs/query';
import { LOG_LEVEL_FILTERS } from '@/core/logs/query';
import { useAllowed } from '@/features/access/components/access-provider';
import type { LogCount, LogMetricRow } from '@/services/logmetrics/runner';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Sparkline } from '@/shared/ui/charts';
import { Icon } from '@/shared/ui/icons';
import { ActionButton, ConfirmButton, Modal, Segmented } from '@/shared/ui/interactive';
import { Chip, Empty, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { deleteLogMetricAction, runLogMetricNowAction, saveLogMetricAction, setLogMetricEnabledAction, testLogMetricAction } from '../actions';

function CountView({ count }: { count: LogCount }) {
  const t = useTranslator();
  const format = useFormat();
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="row wrap" style={{ gap: 8 }}>
        <b className="num">{format.number(count.count, 0)}</b>
        <span className="small muted">{t('logMetric.inWindow', { minutes: Math.round((count.window.to - count.window.from) / 60_000) })}</span>
        {count.truncated ? <Chip tone="warn">{t('logMetric.truncated')}</Chip> : null}
      </div>
      {count.error ? <div className="error-text small mono">{count.error}</div> : null}
      {count.samples.length ? (
        <div className="stack" style={{ gap: 4 }}>
          <span className="label">{t('logMetric.samples')}</span>
          {count.samples.map((sample, index) => (
            <div key={index} className="xs mono">
              <span className="faint">{format.dateTime(sample.at)}</span> <Chip tone={sample.level === 'error' ? 'crit' : sample.level === 'warn' ? 'warn' : 'muted'}>{sample.level}</Chip> {sample.text}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function LogMetricEditor({ project, row, resources, onClose }: { project: { id: string }; row: LogMetricRow | null; resources: { id: string; name: string }[]; onClose: () => void }) {
  const t = useTranslator();
  const [name, setName] = useState(row?.name ?? '');
  const [resourceId, setResourceId] = useState(row?.resourceId ?? resources[0]?.id ?? '');
  const [text, setText] = useState(row?.text ?? '');
  const [level, setLevel] = useState<LogLevelFilter>((row?.level as LogLevelFilter) ?? 'error');
  const [source, setSource] = useState(row?.source ?? '');
  const [intervalSec, setIntervalSec] = useState(row?.intervalSec ?? 300);
  const [alertOn, setAlertOn] = useState(Boolean(row?.alert));
  const [op, setOp] = useState<LogAlert['op']>(row?.alert?.op ?? 'above');
  const [threshold, setThreshold] = useState(String(row?.alert?.threshold ?? 10));
  const [forRuns, setForRuns] = useState(row?.alert?.forRuns ?? 1);
  const [severity, setSeverity] = useState<'WARN' | 'CRIT'>(row?.alert?.severity ?? 'WARN');
  const [enabled, setEnabled] = useState(row?.enabled ?? true);
  const [error, setError] = useState<string | null>(null);
  const [tested, setTested] = useState<LogCount | null>(null);
  const [pending, start] = useTransition();
  const input = () => ({ name, resourceId, text, level, source, intervalSec, alert: alertOn ? { op, threshold: Number(threshold), forRuns, severity } : null, enabled });
  const test = () =>
    start(async () => {
      setError(null);
      setTested(null);
      const outcome = await testLogMetricAction(project.id, input());
      if ('error' in outcome) setError(outcome.error);
      else setTested(outcome.result);
    });
  const save = () =>
    start(async () => {
      setError(null);
      const outcome = await saveLogMetricAction(project.id, row?.id ?? null, input());
      if ('error' in outcome) setError(outcome.error);
      else onClose();
    });
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={row ? t('logMetric.edit') : t('logMetric.new')}
      footer={
        <div className="row">
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn" disabled={pending || !resourceId} onClick={test}>
            <Icon name="play" size={14} />
            {t('logMetric.test')}
          </button>
          <button type="button" className="btn btn-primary" disabled={pending} onClick={save}>
            <Icon name="check" size={14} />
            {t('common.save')}
          </button>
        </div>
      }
    >
      <div className="form">
        <p className="small muted">{t('logMetric.editorLede')}</p>
        <div className="form-grid">
          <div className="field">
            <label className="label" htmlFor="lm-name">
              {t('logMetric.field.name')}
            </label>
            <input id="lm-name" className="input" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} placeholder={t('logMetric.field.namePlaceholder')} />
          </div>
          <div className="field">
            <label className="label" htmlFor="lm-resource">
              {t('logMetric.field.resource')}
            </label>
            <SelectBox id="lm-resource" className="select" value={resourceId} onChange={(event) => setResourceId(event.target.value)}>
              {resources.map((resource) => (
                <option key={resource.id} value={resource.id}>
                  {resource.name}
                </option>
              ))}
            </SelectBox>
          </div>
          <div className="field">
            <label className="label" htmlFor="lm-text">
              {t('logMetric.field.text')}
            </label>
            <input id="lm-text" className="input mono" value={text} onChange={(event) => setText(event.target.value)} maxLength={500} placeholder="status=500" />
            <span className="hint">{t('logMetric.field.textHint')}</span>
          </div>
          <div className="field">
            <span className="label">{t('logMetric.field.level')}</span>
            <Segmented value={level} options={LOG_LEVEL_FILTERS.map((value) => ({ value, label: t(`logs.level.${value}` as MessageKey) }))} onChange={(value) => setLevel(value as LogLevelFilter)} />
          </div>
          <div className="field">
            <label className="label" htmlFor="lm-source">
              {t('logMetric.field.source')}
            </label>
            <input id="lm-source" className="input mono" value={source} onChange={(event) => setSource(event.target.value)} maxLength={200} />
            <span className="hint">{t('logMetric.field.sourceHint')}</span>
          </div>
          <div className="field">
            <label className="label" htmlFor="lm-interval">
              {t('logMetric.field.interval')}
            </label>
            <SelectBox id="lm-interval" className="select" value={intervalSec} onChange={(event) => setIntervalSec(Number(event.target.value))}>
              {LOG_METRIC_INTERVALS.map((seconds) => (
                <option key={seconds} value={seconds}>
                  {t('check.minutes', { n: seconds / 60 })}
                </option>
              ))}
            </SelectBox>
            <span className="hint">{t('logMetric.field.intervalHint')}</span>
          </div>
        </div>
        <label className="check small">
          <input type="checkbox" checked={alertOn} onChange={(event) => setAlertOn(event.target.checked)} />
          {t('logMetric.field.alert')}
        </label>
        {alertOn ? (
          <div className="form-grid">
            <div className="field">
              <span className="label">{t('logMetric.field.when')}</span>
              <Segmented value={op} options={[{ value: 'above', label: t('logMetric.op.above') }, { value: 'below', label: t('logMetric.op.below') }]} onChange={(value) => setOp(value as LogAlert['op'])} />
            </div>
            <div className="field">
              <label className="label" htmlFor="lm-threshold">
                {t('logMetric.field.threshold')}
              </label>
              <input id="lm-threshold" className="input" type="number" min={0} value={threshold} onChange={(event) => setThreshold(event.target.value)} />
            </div>
            <div className="field">
              <label className="label" htmlFor="lm-for">
                {t('logMetric.field.forRuns')}
              </label>
              <input id="lm-for" className="input" type="number" min={1} max={10} value={forRuns} onChange={(event) => setForRuns(Number(event.target.value))} />
            </div>
            <div className="field">
              <span className="label">{t('check.field.severity')}</span>
              <Segmented value={severity} options={[{ value: 'WARN', label: t('severity.WARN') }, { value: 'CRIT', label: t('severity.CRIT') }]} onChange={(value) => setSeverity(value as 'WARN' | 'CRIT')} />
            </div>
          </div>
        ) : null}
        <label className="check small">
          <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
          {t('logMetric.field.enabled')}
        </label>
        {error ? <div className="error-text small">{t(error as MessageKey)}</div> : null}
        {tested ? <CountView count={tested} /> : null}
      </div>
    </Modal>
  );
}

export function LogMetricsView({ project, rows, resources }: { project: { id: string }; rows: LogMetricRow[]; resources: { id: string; name: string }[] }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const [editing, setEditing] = useState<LogMetricRow | 'new' | null>(null);
  const [ran, setRan] = useState<{ name: string; count: LogCount } | null>(null);
  return (
    <div className="stack">
      <Panel
        title={t('logMetric.title')}
        icon="logs"
        actions={
          allowed('reliability.logMetrics.manage') ? (
            <button type="button" className="btn btn-primary btn-sm" disabled={!resources.length} onClick={() => setEditing('new')}>
              <Icon name="plus" size={14} />
              {t('logMetric.new')}
            </button>
          ) : null
        }
      >
        <p className="small muted">{t('logMetric.lede')}</p>
        {!resources.length ? <p className="small faint">{t('logMetric.noReadable')}</p> : null}
        {!rows.length ? (
          <Empty title={t('logMetric.empty')} body={t('logMetric.emptyBody')} />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('logMetric.field.name')}</th>
                  <th>{t('logMetric.last')}</th>
                  <th>{t('logMetric.trend')}</th>
                  <th>{t('logMetric.field.alert')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} style={{ opacity: row.enabled ? 1 : 0.6 }}>
                    <td>
                      <b className="small">{row.name}</b>
                      <div className="xs mono faint">
                        {row.resourceName} · {t(`logs.level.${row.level}` as MessageKey)}
                        {row.text ? ` · "${row.text}"` : ''}
                        {row.source ? ` · ${row.source}` : ''}
                      </div>
                      {row.lastError ? <div className="xs error-text mono">{row.lastError}</div> : null}
                    </td>
                    <td className="small">
                      <b className="num">{row.lastCount === null ? '—' : format.number(row.lastCount, 0)}</b>
                      {row.lastTruncated ? <Chip tone="warn">{t('logMetric.truncated')}</Chip> : null}
                      <div className="xs faint">{row.lastRunAt ? format.ago(row.lastRunAt) : t('check.pending')}</div>
                    </td>
                    <td>{row.history.length > 1 ? <Sparkline values={row.history.map((point) => point.value)} width={120} height={28} /> : <span className="xs faint">—</span>}</td>
                    <td className="small">
                      {row.alert ? (
                        <>
                          {t('logMetric.alertLine', { op: t(`logMetric.op.${row.alert.op}` as MessageKey), threshold: format.number(row.alert.threshold, 0), runs: row.alert.forRuns })}
                          {row.breaches >= row.alert.forRuns ? <Chip tone={row.alert.severity === 'CRIT' ? 'crit' : 'warn'}>{t('logMetric.breached')}</Chip> : null}
                        </>
                      ) : (
                        <span className="faint">{t('logMetric.noAlert')}</span>
                      )}
                    </td>
                    <td>
                      <div className="row wrap" style={{ gap: 6 }}>
                        {allowed('reliability.logMetrics.run') ? (
                          <ActionButton
                            small
                            variant="ghost"
                            icon="play"
                            action={async () => {
                              const outcome = await runLogMetricNowAction(project.id, row.id);
                              if ('result' in outcome) setRan({ name: row.name, count: outcome.result });
                            }}
                          >
                            {t('check.runNow')}
                          </ActionButton>
                        ) : null}
                        {allowed('reliability.logMetrics.manage') ? (
                          <>
                            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEditing(row)}>
                              <Icon name="edit" size={13} />
                              {t('common.edit')}
                            </button>
                            <ActionButton small variant="ghost" action={() => setLogMetricEnabledAction(project.id, row.id, !row.enabled)}>
                              {row.enabled ? t('common.disable') : t('common.enable')}
                            </ActionButton>
                            <ConfirmButton label={t('common.delete')} icon="trash" small variant="ghost" title={t('logMetric.deleteTitle', { name: row.name })} body={t('logMetric.deleteBody')} confirmLabel={t('common.delete')} onConfirm={() => deleteLogMetricAction(project.id, row.id)} />
                          </>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      {editing ? <LogMetricEditor project={project} row={editing === 'new' ? null : editing} resources={resources} onClose={() => setEditing(null)} /> : null}
      {ran ? (
        <Modal open onClose={() => setRan(null)} title={ran.name}>
          <CountView count={ran.count} />
        </Modal>
      ) : null}
    </div>
  );
}
