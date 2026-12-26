'use client';

import { useState, useTransition } from 'react';
import type { Shift } from '@/core/incidents/oncall';
import { useAllowed } from '@/features/access/components/access-provider';
import type { IncidentDirectory, ScheduleRow } from '@/services/incidents/read';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useNow } from '@/shared/lib/clock';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, Modal } from '@/shared/ui/interactive';
import { Chip, Empty, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { addOverrideAction, deleteScheduleAction, removeOverrideAction, saveScheduleAction } from '../actions';
import { fromLocalInput, toLocalInput } from './shared';

const TIME_ZONES = ['UTC', 'Europe/Istanbul', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Los_Angeles', 'Asia/Dubai', 'Asia/Singapore'];

function todayIn(timeZone: string, at: number): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
  } catch {
    return new Date(at).toISOString().slice(0, 10);
  }
}

export function OnCallView({ project, rows, directory }: { project: { id: string }; rows: ScheduleRow[]; directory: IncidentDirectory }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const [editing, setEditing] = useState<ScheduleRow | 'new' | null>(null);
  const [overriding, setOverriding] = useState<ScheduleRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const userName = new Map(directory.users.map((user) => [user.id, user.name]));
  const nameOf = (id: string) => userName.get(id) ?? t('oncall.unknownUser');

  return (
    <div className="stack-lg">
      <Panel
        title={t('oncall.title')}
        icon="calendar"
        actions={
          allowed('incidents.oncall.manage') ? (
            <button type="button" className="btn btn-sm btn-primary" onClick={() => setEditing('new')}>
              <Icon name="plus" size={13} />
              {t('oncall.new')}
            </button>
          ) : null
        }
      >
        <p className="small muted" style={{ marginBottom: 12 }}>
          {t('oncall.lede')}
        </p>
        {error ? <div className="error-text small">{t(error as MessageKey)}</div> : null}
        {!rows.length ? (
          <Empty title={t('oncall.none')} body={t('oncall.noneBody')} />
        ) : (
          <div className="stack-lg">
            {rows.map((row) => (
              <div key={row.id} className="action-card stack" style={{ gap: 10 }}>
                <div className="row spread wrap">
                  <span className="row" style={{ gap: 8 }}>
                    <b>{row.name}</b>
                    <span className="faint xs mono">{row.timeZone}</span>
                  </span>
                  <span className="row wrap" style={{ gap: 6 }}>
                    {allowed('incidents.oncall.override') ? (
                      <button type="button" className="btn btn-sm" onClick={() => setOverriding(row)}>
                        <Icon name="users" size={13} />
                        {t('oncall.override')}
                      </button>
                    ) : null}
                    {allowed('incidents.oncall.manage') ? (
                      <>
                        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEditing(row)}>
                          <Icon name="edit" size={13} />
                          {t('common.edit')}
                        </button>
                        <ConfirmButton
                          label={t('common.delete')}
                          icon="trash"
                          small
                          variant="ghost"
                          title={t('oncall.deleteTitle', { name: row.name })}
                          body={t('oncall.deleteBody')}
                          confirmLabel={t('common.delete')}
                          onConfirm={async () => {
                            setError(null);
                            const result = await deleteScheduleAction(row.id);
                            if ('error' in result) setError(result.error);
                          }}
                        />
                      </>
                    ) : null}
                  </span>
                </div>
                {row.now ? (
                  <div className="row wrap" style={{ gap: 8 }}>
                    <Chip tone="ok">
                      <Icon name="phone" size={11} />
                      {t('oncall.now')}
                    </Chip>
                    <b>{nameOf(row.now.userId)}</b>
                    {row.now.override ? <Chip tone="warn">{t('oncall.isOverride')}</Chip> : null}
                    <span className="faint xs">{t('oncall.until', { at: format.dateTime(row.now.to) })}</span>
                  </div>
                ) : (
                  <div className="small muted">{t('oncall.noRotation')}</div>
                )}
                {row.rotation ? (
                  <div className="small muted">
                    {t('oncall.rotationSummary', { count: row.rotation.participants.length, days: row.rotation.lengthDays, handoff: row.rotation.handoff, start: row.rotation.start })}
                    {' · '}
                    {row.rotation.participants.map(nameOf).join(' → ')}
                  </div>
                ) : null}
                <ShiftStrip shifts={row.upcoming} nameOf={nameOf} />
                {row.overrides.length ? (
                  <div className="stack" style={{ gap: 4 }}>
                    <span className="eyebrow">{t('oncall.overrides')}</span>
                    {row.overrides.map((item) => (
                      <div key={`${item.userId}:${item.from}`} className="row wrap small" style={{ gap: 8 }}>
                        <b>{nameOf(item.userId)}</b>
                        <span className="faint xs">
                          {format.dateTime(item.from)} → {format.dateTime(item.to)}
                        </span>
                        {item.note ? <span className="muted xs">{item.note}</span> : null}
                        {allowed('incidents.oncall.override') ? (
                          <ConfirmButton label={t('common.delete')} small variant="ghost" title={t('oncall.removeOverride')} body={t('oncall.removeOverrideBody')} confirmLabel={t('common.delete')} onConfirm={() => removeOverrideAction(row.id, item.from, item.userId)} />
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </Panel>
      {editing ? <ScheduleEditor project={project} row={editing === 'new' ? null : editing} directory={directory} onClose={() => setEditing(null)} /> : null}
      {overriding ? <OverrideEditor row={overriding} directory={directory} onClose={() => setOverriding(null)} /> : null}
    </div>
  );
}

function ShiftStrip({ shifts, nameOf }: { shifts: Shift[]; nameOf: (id: string) => string }) {
  const t = useTranslator();
  const format = useFormat();
  if (!shifts.length) return null;
  const first = shifts[0].from;
  const last = shifts[shifts.length - 1].to;
  const total = Math.max(1, last - first);
  return (
    <div className="stack" style={{ gap: 4 }}>
      <span className="eyebrow">{t('oncall.upcoming')}</span>
      <div className="shift-bar">
        {shifts.map((shift) => (
          <span key={`${shift.userId}:${shift.from}`} className={shift.override ? 'is-override' : undefined} style={{ flexGrow: (shift.to - shift.from) / total, flexBasis: 0 }} title={`${nameOf(shift.userId)} · ${format.dateTime(shift.from)} → ${format.dateTime(shift.to)}`}>
            {nameOf(shift.userId)}
          </span>
        ))}
      </div>
      <div className="row spread faint xs">
        <span>{format.dateTime(first)}</span>
        <span>{format.dateTime(last)}</span>
      </div>
    </div>
  );
}

function ScheduleEditor({ project, row, directory, onClose }: { project: { id: string }; row: ScheduleRow | null; directory: IncidentDirectory; onClose: () => void }) {
  const t = useTranslator();
  const now = useNow();
  const [name, setName] = useState(row?.name ?? '');
  const [timeZone, setTimeZone] = useState(row?.timeZone ?? 'Europe/Istanbul');
  const [participants, setParticipants] = useState<string[]>(row?.rotation?.participants ?? []);
  const [lengthDays, setLengthDays] = useState(row?.rotation?.lengthDays ?? 7);
  const [handoff, setHandoff] = useState(row?.rotation?.handoff ?? '09:00');
  const [startDay, setStartDay] = useState(row?.rotation?.start ?? todayIn(row?.timeZone ?? 'Europe/Istanbul', now));
  const [pick, setPick] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const userName = new Map(directory.users.map((user) => [user.id, user.name]));
  const move = (index: number, by: number) => {
    const target = index + by;
    if (target < 0 || target >= participants.length) return;
    const next = [...participants];
    [next[index], next[target]] = [next[target], next[index]];
    setParticipants(next);
  };
  const save = () =>
    start(async () => {
      setError(null);
      const result = await saveScheduleAction(project.id, row?.id ?? null, { name, timeZone, rotation: { participants, lengthDays, handoff, start: startDay }, overrides: row?.overrides ?? [] });
      if ('error' in result) setError(result.error);
      else onClose();
    });
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={row ? row.name : t('oncall.new')}
      footer={
        <div className="row">
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={pending || !name.trim() || !participants.length} onClick={save}>
            <Icon name="check" size={14} />
            {t('common.save')}
          </button>
        </div>
      }
    >
      <div className="form">
        <div className="form-grid">
          <div className="field">
            <label htmlFor="oc-name">{t('oncall.field.name')}</label>
            <input id="oc-name" className="input" value={name} onChange={(event) => setName(event.target.value)} maxLength={80} required autoFocus />
          </div>
          <div className="field">
            <label htmlFor="oc-tz">{t('flow.trigger.timeZone')}</label>
            <input id="oc-tz" className="input mono" list="oc-tzs" value={timeZone} onChange={(event) => setTimeZone(event.target.value)} />
            <datalist id="oc-tzs">
              {TIME_ZONES.map((zone) => (
                <option key={zone} value={zone} />
              ))}
            </datalist>
          </div>
          <div className="field">
            <label htmlFor="oc-length">{t('oncall.field.lengthDays')}</label>
            <input id="oc-length" className="input" type="number" min={1} max={56} value={lengthDays} onChange={(event) => setLengthDays(Math.max(1, Math.min(56, Number(event.target.value) || 1)))} />
          </div>
          <div className="field">
            <label htmlFor="oc-handoff">{t('oncall.field.handoff')}</label>
            <input id="oc-handoff" className="input" type="time" value={handoff} onChange={(event) => setHandoff(event.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="oc-start">{t('oncall.field.start')}</label>
            <input id="oc-start" className="input" type="date" value={startDay} onChange={(event) => setStartDay(event.target.value)} />
            <span className="hint">{t('oncall.field.startHint')}</span>
          </div>
          <div className="field full">
            <span className="label">{t('oncall.field.participants')}</span>
            <div className="stack" style={{ gap: 6 }}>
              {participants.map((id, index) => (
                <div key={id} className="row" style={{ gap: 6 }}>
                  <span className="faint xs mono" style={{ width: 18 }}>
                    {index + 1}.
                  </span>
                  <b className="grow small">{userName.get(id) ?? t('oncall.unknownUser')}</b>
                  <button type="button" className="icon-btn" disabled={index === 0} aria-label={t('runbooks.moveUp')} onClick={() => move(index, -1)}>
                    <Icon name="chevron" size={13} style={{ transform: 'rotate(-90deg)' }} />
                  </button>
                  <button type="button" className="icon-btn" disabled={index === participants.length - 1} aria-label={t('runbooks.moveDown')} onClick={() => move(index, 1)}>
                    <Icon name="chevron" size={13} style={{ transform: 'rotate(90deg)' }} />
                  </button>
                  <button type="button" className="icon-btn" aria-label={t('common.delete')} onClick={() => setParticipants(participants.filter((item) => item !== id))}>
                    <Icon name="x" size={13} />
                  </button>
                </div>
              ))}
              <div className="row" style={{ gap: 6 }}>
                <SelectBox className="select input-sm grow" value={pick} onChange={(event) => setPick(event.target.value)} aria-label={t('oncall.addParticipant')}>
                  <option value="">{t('oncall.addParticipant')}</option>
                  {directory.users
                    .filter((user) => !participants.includes(user.id))
                    .map((user) => (
                      <option key={user.id} value={user.id}>
                        {user.name} · {user.email}
                      </option>
                    ))}
                </SelectBox>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={!pick}
                  onClick={() => {
                    setParticipants([...participants, pick]);
                    setPick('');
                  }}
                >
                  <Icon name="plus" size={13} />
                  {t('oncall.add')}
                </button>
              </div>
            </div>
            <span className="hint">{t('oncall.field.participantsHint')}</span>
          </div>
        </div>
        {error ? <div className="error-text small">{t(error as MessageKey)}</div> : null}
      </div>
    </Modal>
  );
}

function OverrideEditor({ row, directory, onClose }: { row: ScheduleRow; directory: IncidentDirectory; onClose: () => void }) {
  const t = useTranslator();
  const now = useNow();
  const [userId, setUserId] = useState('');
  const [from, setFrom] = useState(() => toLocalInput(now));
  const [to, setTo] = useState(() => toLocalInput(now + 12 * 3_600_000));
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const save = () =>
    start(async () => {
      setError(null);
      const start = fromLocalInput(from);
      const end = fromLocalInput(to);
      if (!start || !end || end <= start) {
        setError('oncall.error.overrideOrder');
        return;
      }
      const result = await addOverrideAction(row.id, { userId, from: start, to: end, note: note.trim() || undefined });
      if ('error' in result) setError(result.error);
      else onClose();
    });
  return (
    <Modal
      open
      onClose={onClose}
      title={t('oncall.overrideTitle', { name: row.name })}
      footer={
        <div className="row">
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={pending || !userId} onClick={save}>
            <Icon name="check" size={14} />
            {t('oncall.override')}
          </button>
        </div>
      }
    >
      <div className="form">
        <p className="small muted">{t('oncall.overrideLede')}</p>
        <div className="form-grid">
          <div className="field full">
            <label htmlFor="ov-user">{t('oncall.field.who')}</label>
            <SelectBox id="ov-user" className="select" value={userId} onChange={(event) => setUserId(event.target.value)}>
              <option value="">—</option>
              {directory.users.map((user) => (
                <option key={user.id} value={user.id}>
                  {user.name} · {user.email}
                </option>
              ))}
            </SelectBox>
          </div>
          <div className="field">
            <label htmlFor="ov-from">{t('maintenance.field.from')}</label>
            <input id="ov-from" className="input" type="datetime-local" value={from} onChange={(event) => setFrom(event.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="ov-to">{t('maintenance.field.to')}</label>
            <input id="ov-to" className="input" type="datetime-local" value={to} onChange={(event) => setTo(event.target.value)} />
          </div>
          <div className="field full">
            <label htmlFor="ov-note">{t('oncall.field.note')}</label>
            <input id="ov-note" className="input" value={note} onChange={(event) => setNote(event.target.value)} maxLength={200} />
          </div>
        </div>
        {error ? <div className="error-text small">{t(error as MessageKey)}</div> : null}
      </div>
    </Modal>
  );
}
