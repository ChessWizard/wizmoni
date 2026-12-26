'use client';

import { useState, useTransition } from 'react';
import { nextRuns, parseCron } from '@/core/flows/cron';
import type { MaintenanceInput } from '@/core/incidents/silence';
import { useAllowed } from '@/features/access/components/access-provider';
import type { IncidentDirectory, MaintenanceRow, SilenceRow } from '@/services/incidents/read';
import type { MessageKey } from '@/shared/i18n/translate';
import { translateDynamic } from '@/shared/i18n/translate';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { useNow } from '@/shared/lib/clock';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ActionButton, ConfirmButton, Modal, Segmented } from '@/shared/ui/interactive';
import { Chip, Empty, Panel } from '@/shared/ui/primitives';
import { deleteMaintenanceAction, endMaintenanceNowAction, expireSilenceAction, saveMaintenanceAction, saveSilenceAction, setMaintenanceEnabledAction } from '../actions';
import { MultiPick, fromLocalInput, toLocalInput } from './shared';

type Severity = 'INFO' | 'WARN' | 'CRIT';
const TIME_ZONES = ['UTC', 'Europe/Istanbul', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Los_Angeles', 'Asia/Dubai', 'Asia/Singapore'];

export function SilencesView({ project, silences, windows, directory, ruleKeys }: { project: { id: string }; silences: SilenceRow[]; windows: MaintenanceRow[]; directory: IncidentDirectory; ruleKeys: string[] }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  const [silenceOpen, setSilenceOpen] = useState(false);
  const [editing, setEditing] = useState<MaintenanceRow | 'new' | null>(null);
  const [showExpired, setShowExpired] = useState(false);
  const resourceName = new Map(directory.resources.map((resource) => [resource.id, resource.name]));
  const visible = silences.filter((row) => showExpired || row.state !== 'expired');
  const ruleTitle = (key: string) => (key.includes('*') ? key : translateDynamic(locale, `rule.${key}.title`, undefined, key));

  return (
    <div className="stack-lg">
      <Panel
        title={t('silences.title')}
        icon="mute"
        actions={
          <>
            <label className="check small">
              <input type="checkbox" checked={showExpired} onChange={(event) => setShowExpired(event.target.checked)} />
              {t('silences.showExpired')}
            </label>
            {allowed('incidents.silences.manage') ? (
              <button type="button" className="btn btn-sm btn-primary" onClick={() => setSilenceOpen(true)}>
                <Icon name="plus" size={13} />
                {t('silences.new')}
              </button>
            ) : null}
          </>
        }
      >
        <p className="small muted" style={{ marginBottom: 12 }}>
          {t('silences.lede')}
        </p>
        {!visible.length ? (
          <Empty title={t('silences.none')} body={t('silences.noneBody')} />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('silences.col.matches')}</th>
                  <th>{t('silences.col.window')}</th>
                  <th>{t('silences.col.reason')}</th>
                  <th>{t('silences.col.state')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {visible.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <div className="row wrap" style={{ gap: 4 }}>
                        {row.matchers.incidentId ? <Chip tone="crit">{t('silences.match.incident')}</Chip> : null}
                        {row.matchers.findingId ? <Chip tone="warn">{t('silences.match.finding')}</Chip> : null}
                        {row.matchers.resourceIds.map((id) => (
                          <Chip key={id} tone="muted">
                            {resourceName.get(id) ?? '?'}
                          </Chip>
                        ))}
                        {row.matchers.ruleKeys.map((key) => (
                          <Chip key={key} tone="info">
                            {ruleTitle(key)}
                          </Chip>
                        ))}
                        {row.matchers.subject ? <Chip tone="muted">“{row.matchers.subject}”</Chip> : null}
                        {row.matchers.maxSeverity ? <Chip tone="accent">≤ {t(`severity.${row.matchers.maxSeverity}`)}</Chip> : null}
                      </div>
                    </td>
                    <td className="xs">
                      <div>{format.dateTime(row.startsAt)}</div>
                      <div className="faint">→ {format.dateTime(row.endsAt)}</div>
                    </td>
                    <td className="small">
                      {row.reason ?? <span className="faint">—</span>}
                      {row.createdBy ? <div className="faint xs">{row.createdBy}</div> : null}
                    </td>
                    <td>
                      <Chip tone={row.state === 'active' ? 'warn' : row.state === 'scheduled' ? 'info' : 'muted'}>{t(`silences.state.${row.state}`)}</Chip>
                    </td>
                    <td>
                      {allowed('incidents.silences.manage') && row.state !== 'expired' ? (
                        <ConfirmButton label={t('silences.expire')} small variant="ghost" title={t('silences.expireTitle')} body={t('silences.expireBody')} confirmLabel={t('silences.expire')} onConfirm={() => expireSilenceAction(row.id)} />
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <Panel
        title={t('maintenance.title')}
        icon="wrench"
        actions={
          allowed('incidents.silences.maintenance') ? (
            <button type="button" className="btn btn-sm btn-primary" onClick={() => setEditing('new')}>
              <Icon name="plus" size={13} />
              {t('maintenance.new')}
            </button>
          ) : null
        }
      >
        <p className="small muted" style={{ marginBottom: 12 }}>
          {t('maintenance.lede')}
        </p>
        {!windows.length ? (
          <Empty title={t('maintenance.none')} body={t('maintenance.noneBody')} />
        ) : (
          <div className="grid cols-2">
            {windows.map((row) => (
              <div key={row.id} className="action-card stack" style={{ gap: 8 }}>
                <div className="row spread wrap">
                  <b>{row.name}</b>
                  <span className="row" style={{ gap: 6 }}>
                    {row.current ? <Chip tone="warn">{t('maintenance.inProgress')}</Chip> : null}
                    {row.public ? <Chip tone="info">{t('incident.public')}</Chip> : null}
                    <Chip tone={row.enabled ? 'ok' : 'muted'}>{row.enabled ? t('flow.on') : t('flow.off')}</Chip>
                  </span>
                </div>
                {row.description ? <div className="small muted clamp-2">{row.description}</div> : null}
                <div className="small">
                  {row.schedule?.type === 'recurring'
                    ? t('maintenance.recurring', { cron: row.schedule.cron, zone: row.schedule.timeZone, duration: format.duration(row.schedule.durationMin * 60) })
                    : row.schedule?.type === 'once'
                      ? t('maintenance.once', { from: format.dateTime(row.schedule.startsAt), to: format.dateTime(row.schedule.endsAt) })
                      : '—'}
                </div>
                {row.current ? <div className="xs" style={{ color: 'var(--warn)' }}>{t('maintenance.endsAt', { at: format.dateTime(row.current.to) })}</div> : row.next ? <div className="xs faint">{t('maintenance.nextAt', { from: format.dateTime(row.next.from), to: format.dateTime(row.next.to) })}</div> : <div className="xs faint">{t('maintenance.noNext')}</div>}
                <div className="row wrap" style={{ gap: 4 }}>
                  {row.resourceIds.length ? (
                    row.resourceIds.map((id) => (
                      <Chip key={id} tone="muted">
                        {resourceName.get(id) ?? '?'}
                      </Chip>
                    ))
                  ) : (
                    <Chip tone="crit">{t('maintenance.allResources')}</Chip>
                  )}
                </div>
                {allowed('incidents.silences.maintenance') ? (
                  <div className="row wrap" style={{ gap: 6 }}>
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEditing(row)}>
                      <Icon name="edit" size={13} />
                      {t('common.edit')}
                    </button>
                    <ActionButton small variant="ghost" action={() => setMaintenanceEnabledAction(row.id, !row.enabled)}>
                      {row.enabled ? t('maintenance.disable') : t('maintenance.enable')}
                    </ActionButton>
                    {row.current ? (
                      <ConfirmButton label={t('maintenance.endNow')} small variant="ghost" title={t('maintenance.endNowTitle')} body={t('maintenance.endNowBody')} confirmLabel={t('maintenance.endNow')} onConfirm={() => endMaintenanceNowAction(row.id)} />
                    ) : null}
                    <ConfirmButton label={t('common.delete')} icon="trash" small variant="ghost" title={t('maintenance.deleteTitle', { name: row.name })} body={t('maintenance.deleteBody')} confirmLabel={t('common.delete')} onConfirm={() => deleteMaintenanceAction(row.id)} />
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </Panel>
      {silenceOpen ? <SilenceEditor project={project} directory={directory} ruleKeys={ruleKeys} onClose={() => setSilenceOpen(false)} /> : null}
      {editing ? <MaintenanceEditor project={project} row={editing === 'new' ? null : editing} directory={directory} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}

function SilenceEditor({ project, directory, ruleKeys, onClose }: { project: { id: string }; directory: IncidentDirectory; ruleKeys: string[]; onClose: () => void }) {
  const t = useTranslator();
  const locale = useLocale();
  const now = useNow();
  const [resourceIds, setResourceIds] = useState<string[]>([]);
  const [rules, setRules] = useState<string[]>([]);
  const [subject, setSubject] = useState('');
  const [maxSeverity, setMaxSeverity] = useState<Severity | ''>('');
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState(() => toLocalInput(now + 2 * 3_600_000));
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const save = () =>
    start(async () => {
      setError(null);
      const end = fromLocalInput(endsAt);
      if (!end) {
        setError('silence.error.order');
        return;
      }
      const result = await saveSilenceAction(project.id, {
        reason: reason.trim() || undefined,
        matchers: { resourceIds, ruleKeys: rules, subject: subject.trim(), ...(maxSeverity ? { maxSeverity } : {}) },
        startsAt: fromLocalInput(startsAt) ?? undefined,
        endsAt: end,
      });
      if ('error' in result) setError(result.error);
      else onClose();
    });
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={t('silences.new')}
      footer={
        <div className="row">
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={pending} onClick={save}>
            <Icon name="mute" size={14} />
            {t('silences.create')}
          </button>
        </div>
      }
    >
      <div className="form">
        <p className="small muted">{t('silences.editorLede')}</p>
        <div className="form-grid">
          <div className="field">
            <span className="label">{t('silences.field.resources')}</span>
            <MultiPick options={directory.resources.map((resource) => ({ id: resource.id, label: resource.name }))} value={resourceIds} onChange={setResourceIds} />
            <span className="hint">{t('silences.field.resourcesHint')}</span>
          </div>
          <div className="field">
            <span className="label">{t('silences.field.rules')}</span>
            <MultiPick options={ruleKeys.map((key) => ({ id: key, label: translateDynamic(locale, `rule.${key}.title`, undefined, key) }))} value={rules} onChange={setRules} />
          </div>
          <div className="field">
            <label htmlFor="sil-subject">{t('silences.field.subject')}</label>
            <input id="sil-subject" className="input mono" value={subject} onChange={(event) => setSubject(event.target.value)} maxLength={200} placeholder="stream:EVENTS" />
            <span className="hint">{t('silences.field.subjectHint')}</span>
          </div>
          <div className="field">
            <span className="label">{t('silences.field.maxSeverity')}</span>
            <Segmented<Severity | ''> value={maxSeverity} onChange={setMaxSeverity} options={[{ value: '', label: t('silences.anySeverity') }, ...(['INFO', 'WARN', 'CRIT'] as const).map((value) => ({ value, label: `≤ ${t(`severity.${value}`)}` }))]} />
          </div>
          <div className="field">
            <label htmlFor="sil-start">{t('silences.field.startsAt')}</label>
            <input id="sil-start" className="input" type="datetime-local" value={startsAt} onChange={(event) => setStartsAt(event.target.value)} />
            <span className="hint">{t('silences.field.startsAtHint')}</span>
          </div>
          <div className="field">
            <label htmlFor="sil-end">{t('silences.field.endsAt')}</label>
            <input id="sil-end" className="input" type="datetime-local" value={endsAt} onChange={(event) => setEndsAt(event.target.value)} required />
            <span className="hint">{t('silences.field.endsAtHint')}</span>
          </div>
          <div className="field full">
            <label htmlFor="sil-reason">{t('silence.reason')}</label>
            <input id="sil-reason" className="input" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} placeholder={t('silence.reasonPlaceholder')} />
          </div>
        </div>
        {error ? <div className="error-text small">{t(error as MessageKey)}</div> : null}
      </div>
    </Modal>
  );
}

function MaintenanceEditor({ project, row, directory, onClose }: { project: { id: string }; row: MaintenanceRow | null; directory: IncidentDirectory; onClose: () => void }) {
  const t = useTranslator();
  const format = useFormat();
  const now = useNow();
  const schedule = row?.schedule ?? null;
  const [name, setName] = useState(row?.name ?? '');
  const [description, setDescription] = useState(row?.description ?? '');
  const [resourceIds, setResourceIds] = useState<string[]>(row?.resourceIds ?? []);
  const [type, setType] = useState<'once' | 'recurring'>(schedule?.type ?? 'once');
  const [from, setFrom] = useState(schedule?.type === 'once' ? toLocalInput(schedule.startsAt) : toLocalInput(now + 3_600_000));
  const [to, setTo] = useState(schedule?.type === 'once' ? toLocalInput(schedule.endsAt) : toLocalInput(now + 3 * 3_600_000));
  const [cron, setCron] = useState(schedule?.type === 'recurring' ? schedule.cron : '0 3 * * 0');
  const [durationMin, setDurationMin] = useState(schedule?.type === 'recurring' ? schedule.durationMin : 60);
  const [timeZone, setTimeZone] = useState(schedule?.type === 'recurring' ? schedule.timeZone : 'Europe/Istanbul');
  const [announceAfter, setAnnounceAfter] = useState(row?.announceAfter ?? true);
  const [isPublic, setPublic] = useState(row?.public ?? false);
  const [enabled, setEnabled] = useState(row?.enabled ?? true);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const spec = type === 'recurring' ? parseCron(cron) : null;
  const preview = spec ? safeRuns(spec, timeZone, now) : [];
  const save = () =>
    start(async () => {
      setError(null);
      const startsAt = fromLocalInput(from);
      const endsAt = fromLocalInput(to);
      if (type === 'once' && (!startsAt || !endsAt)) {
        setError('maintenance.error.order');
        return;
      }
      const input: MaintenanceInput = {
        name,
        description: description.trim() || undefined,
        resourceIds,
        schedule: type === 'once' ? { type: 'once', startsAt: startsAt as number, endsAt: endsAt as number } : { type: 'recurring', cron, durationMin, timeZone },
        announceAfter,
        public: isPublic,
        enabled,
      };
      const result = await saveMaintenanceAction(project.id, row?.id ?? null, input);
      if ('error' in result) setError(result.error);
      else onClose();
    });
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={row ? row.name : t('maintenance.new')}
      footer={
        <div className="row">
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={pending || !name.trim()} onClick={save}>
            <Icon name="check" size={14} />
            {t('common.save')}
          </button>
        </div>
      }
    >
      <div className="form">
        <div className="form-grid">
          <div className="field full">
            <label htmlFor="mw-name">{t('maintenance.field.name')}</label>
            <input id="mw-name" className="input" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} required autoFocus />
          </div>
          <div className="field full">
            <label htmlFor="mw-desc">{t('maintenance.field.description')}</label>
            <textarea id="mw-desc" className="input" rows={2} value={description} onChange={(event) => setDescription(event.target.value)} maxLength={2000} />
          </div>
          <div className="field full">
            <span className="label">{t('maintenance.field.when')}</span>
            <Segmented<'once' | 'recurring'> value={type} onChange={setType} options={[{ value: 'once', label: t('maintenance.type.once') }, { value: 'recurring', label: t('maintenance.type.recurring') }]} />
          </div>
          {type === 'once' ? (
            <>
              <div className="field">
                <label htmlFor="mw-from">{t('maintenance.field.from')}</label>
                <input id="mw-from" className="input" type="datetime-local" value={from} onChange={(event) => setFrom(event.target.value)} required />
              </div>
              <div className="field">
                <label htmlFor="mw-to">{t('maintenance.field.to')}</label>
                <input id="mw-to" className="input" type="datetime-local" value={to} onChange={(event) => setTo(event.target.value)} required />
              </div>
            </>
          ) : (
            <>
              <div className="field">
                <label htmlFor="mw-cron">{t('maintenance.field.cron')}</label>
                <input id="mw-cron" className="input mono" value={cron} onChange={(event) => setCron(event.target.value)} spellCheck={false} />
                <span className="hint">{t('maintenance.field.cronHint')}</span>
              </div>
              <div className="field">
                <label htmlFor="mw-duration">{t('maintenance.field.duration')}</label>
                <input id="mw-duration" className="input" type="number" min={1} max={1440} value={durationMin} onChange={(event) => setDurationMin(Math.max(1, Math.min(1440, Number(event.target.value) || 1)))} />
              </div>
              <div className="field">
                <label htmlFor="mw-tz">{t('flow.trigger.timeZone')}</label>
                <input id="mw-tz" className="input mono" list="mw-tzs" value={timeZone} onChange={(event) => setTimeZone(event.target.value)} />
                <datalist id="mw-tzs">
                  {TIME_ZONES.map((zone) => (
                    <option key={zone} value={zone} />
                  ))}
                </datalist>
              </div>
              <div className="field">
                <span className="label">{t('maintenance.field.preview')}</span>
                {spec ? <span className="hint">{preview.length ? preview.map((at) => `${format.dateTime(at)} → ${format.dateTime(at + durationMin * 60_000)}`).join(' · ') : t('flow.trigger.never')}</span> : <span className="error-text small">{t('flow.trigger.cronInvalid')}</span>}
              </div>
            </>
          )}
          <div className="field full">
            <span className="label">{t('maintenance.field.resources')}</span>
            <MultiPick options={directory.resources.map((resource) => ({ id: resource.id, label: resource.name }))} value={resourceIds} onChange={setResourceIds} />
            <span className="hint">{resourceIds.length ? t('maintenance.field.resourcesHint') : t('maintenance.field.resourcesAll')}</span>
          </div>
          <div className="field full">
            <label className="check">
              <input type="checkbox" checked={announceAfter} onChange={(event) => setAnnounceAfter(event.target.checked)} />
              {t('maintenance.field.announceAfter')}
            </label>
            <span className="hint">{t('maintenance.field.announceAfterHint')}</span>
            <label className="check">
              <input type="checkbox" checked={isPublic} onChange={(event) => setPublic(event.target.checked)} />
              {t('maintenance.field.public')}
            </label>
            <label className="check">
              <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
              {t('maintenance.field.enabled')}
            </label>
          </div>
        </div>
        {error ? <div className="error-text small">{t(error as MessageKey)}</div> : null}
      </div>
    </Modal>
  );
}

function safeRuns(spec: NonNullable<ReturnType<typeof parseCron>>, timeZone: string, now: number): number[] {
  try {
    return nextRuns(spec, timeZone, now, 3);
  } catch {
    return [];
  }
}
