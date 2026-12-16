'use client';

import { useState, useTransition } from 'react';
import type { ArchiveMode } from '@/core/insights/lifecycle';
import { ARCHIVE_MODES, RESOLVE_NOTE_MAX } from '@/core/insights/lifecycle';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import { SelectBox } from '@/shared/ui/select-box';

type Outcome = { done: number } | { error: string } | { ok: true } | void;

function errorOf(outcome: Outcome): string | null {
  return outcome && 'error' in outcome ? outcome.error : null;
}

export function ArchiveDialog({ title, body, onArchive, onClose }: { title: string; body: string; onArchive: (mode: ArchiveMode) => Promise<Outcome>; onClose: () => void }) {
  const t = useTranslator();
  const [mode, setMode] = useState<ArchiveMode>('escalates');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      footer={
        <div className="row">
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const failure = errorOf(await onArchive(mode));
                if (failure) setError(failure);
                else onClose();
              })
            }
          >
            <Icon name="eyeOff" size={14} />
            {t('archive.action')}
          </button>
        </div>
      }
    >
      <div className="stack">
        <p className="small muted">{body}</p>
        <div className="stack" style={{ gap: 8 }} role="radiogroup" aria-label={t('archive.until')}>
          {ARCHIVE_MODES.map((value) => (
            <label key={value} className="check">
              <input type="radio" name="archive-mode" value={value} checked={mode === value} onChange={() => setMode(value)} />
              {t(`archive.option.${value}` as MessageKey)}
            </label>
          ))}
        </div>
        {error ? <span className="error-text small">{t(error as MessageKey)}</span> : null}
      </div>
    </Modal>
  );
}

export function ResolveDialog({ title, body, onResolve, onClose }: { title: string; body: string; onResolve: (note: string) => Promise<Outcome>; onClose: () => void }) {
  const t = useTranslator();
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      footer={
        <div className="row">
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const failure = errorOf(await onResolve(note));
                if (failure) setError(failure);
                else onClose();
              })
            }
          >
            <Icon name="check" size={14} />
            {t('lifecycle.resolve')}
          </button>
        </div>
      }
    >
      <div className="stack">
        <p className="small muted">{body}</p>
        <div className="field">
          <label htmlFor="lifecycle-resolve-note">{t('lifecycle.note')}</label>
          <textarea id="lifecycle-resolve-note" className="input" rows={3} value={note} maxLength={RESOLVE_NOTE_MAX} onChange={(event) => setNote(event.target.value)} />
        </div>
        {error ? <span className="error-text small">{t(error as MessageKey)}</span> : null}
      </div>
    </Modal>
  );
}

export interface BulkChoice {
  key: string;
  label: string;
  icon: 'check' | 'refresh' | 'eye' | 'eyeOff';
  run: () => Promise<Outcome>;
}

export function BulkBar({ count, choices, archive, onClear, onDone }: { count: number; choices: BulkChoice[]; archive: ((mode: ArchiveMode) => Promise<Outcome>) | null; onClear: () => void; onDone: () => void }) {
  const t = useTranslator();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run = (work: () => Promise<Outcome>) =>
    start(async () => {
      const failure = errorOf(await work());
      setError(failure);
      if (!failure) onDone();
    });
  if (!count) return null;
  return (
    <div className="trust-bulk" role="toolbar" aria-label={t('bulk.label')}>
      <span className="small">
        <b>{t('bulk.selected', { count })}</b>
      </span>
      {choices.map((choice) => (
        <button key={choice.key} type="button" className="btn btn-sm" disabled={pending} onClick={() => run(choice.run)}>
          <Icon name={choice.icon} size={13} />
          {choice.label}
        </button>
      ))}
      {archive ? (
        <SelectBox
          className="select trust-bulk-select"
          aria-label={t('archive.action')}
          value=""
          disabled={pending}
          onChange={(event) => {
            const mode = event.target.value as ArchiveMode;
            if ((ARCHIVE_MODES as readonly string[]).includes(mode)) run(() => archive(mode));
          }}
        >
          <option value="">{t('archive.action')}…</option>
          {ARCHIVE_MODES.map((mode) => (
            <option key={mode} value={mode}>
              {t(`archive.option.${mode}` as MessageKey)}
            </option>
          ))}
        </SelectBox>
      ) : null}
      <button type="button" className="btn btn-sm btn-ghost" onClick={onClear}>
        {t('bulk.clear')}
      </button>
      {error ? <span className="error-text xs">{t(error as MessageKey)}</span> : null}
    </div>
  );
}

export function PickBox({ checked, label, onChange }: { checked: boolean; label: string; onChange: (checked: boolean) => void }) {
  return (
    <label className="check trust-pick-box" aria-label={label} title={label}>
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
    </label>
  );
}
