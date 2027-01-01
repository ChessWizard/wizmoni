'use client';

import type { ReactNode } from 'react';
import { useMemo, useState } from 'react';
import type { EntryType } from '@/core/environments/model';
import { ENTRY_TYPES, kindOf } from '@/core/environments/model';
import type { EnvironmentRights, EnvironmentView, EnvironmentsData } from '@/services/environments/view';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { Icon } from '@/shared/ui/icons';
import { Modal, Segmented } from '@/shared/ui/interactive';
import { Chip } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import type { CopyDraft, CopyRow, FileDraft, FileRow, Standing } from '../bring';
import { copyChange, copyRows, fileChange, fileRows, mayWrite, moves, unreadLines, withPasted } from '../bring';
import type { Flash } from './env-bits';
import { ApprovalFields, CopySecrets, ErrorLine, SubmitButton, TYPE_ICON, useChange } from './env-bits';

const MAX_FILE = 1024 * 1024;
const HIDDEN = '••••••••';
const literal = (value: string): ReactNode => <span className="mono">{value}</span>;

export type BringFrom = 'file' | 'copy';
type Choices = Pick<FileDraft, 'skipped' | 'overwrite'>;

function StandingChip({ standing, overwrite }: { standing: Standing; overwrite: boolean }) {
  const t = useTranslator();
  if (standing === 'new') return null;
  if (standing === 'empty') return <Chip tone="info">{t('env.import.fills')}</Chip>;
  if (standing === 'same') return <Chip>{t('env.import.same')}</Chip>;
  return <Chip tone={overwrite ? 'warn' : 'muted'}>{overwrite ? t('env.import.replaces') : t('env.import.keeps')}</Chip>;
}

function RowList<T extends FileRow | CopyRow>({ rows, draft, onDraft, detail, children }: { rows: readonly T[]; draft: Choices; onDraft: (choices: Choices) => void; detail: (row: T) => ReactNode; children: (row: T) => ReactNode }) {
  const t = useTranslator();
  const open = rows.filter((row) => row.allowed);
  const conflicts = rows.filter((row) => row.on && row.standing === 'other').length;
  const skip = (skipped: Record<string, boolean>) => onDraft({ skipped, overwrite: draft.overwrite });
  return (
    <>
      <div className="row spread wrap">
        <label className="check">
          <input type="checkbox" checked={open.length > 0 && open.every((row) => row.on)} disabled={!open.length} onChange={(event) => skip(Object.fromEntries(rows.map((row) => [row.key, !event.target.checked])))} />
          {t('env.import.all', { count: rows.length })}
        </label>
        {conflicts ? (
          <label className="check">
            <input type="checkbox" checked={draft.overwrite} onChange={(event) => onDraft({ skipped: draft.skipped, overwrite: event.target.checked })} />
            {t('env.import.overwrite', { count: conflicts })}
          </label>
        ) : null}
      </div>
      <ul className="env-import">
        {rows.map((row) => (
          <li key={row.key} className={cn(!row.on && 'is-off')}>
            <input type="checkbox" checked={row.on} disabled={!row.allowed} aria-label={row.key} onChange={(event) => skip({ ...draft.skipped, [row.key]: !event.target.checked })} />
            <span className="env-import-text">
              <span className="mono small break">{row.key}</span>
              <span className="xs muted trunc">{detail(row)}</span>
            </span>
            <span className="row wrap env-import-chips">
              <StandingChip standing={row.standing} overwrite={draft.overwrite} />
              {'warnings' in row
                ? row.warnings.map((warning) => (
                    <Chip key={warning} tone="warn" title={t(`env.warn.${warning}Hint`)}>
                      {t(`env.warn.${warning}`)}
                    </Chip>
                  ))
                : null}
            </span>
            {children(row)}
          </li>
        ))}
      </ul>
      {open.length < rows.length ? <p className="xs muted">{t('env.import.notAllowed')}</p> : null}
    </>
  );
}

function FilePart({ rights, draft, rows, invalid, onDraft, onFailure }: { rights: EnvironmentRights; draft: FileDraft; rows: readonly FileRow[]; invalid: readonly number[]; onDraft: (draft: FileDraft) => void; onFailure: (error: string | null) => void }) {
  const t = useTranslator();
  const [writing, setWriting] = useState(true);
  const open = writing || !rows.length;
  const unread = open ? unreadLines(draft.text, invalid) : invalid;
  const take = (text: string) => {
    onFailure(null);
    onDraft({ ...draft, text });
    setWriting(false);
  };
  const read = async (file: File) => {
    if (file.size > MAX_FILE) onFailure('env.error.importLarge');
    else take(await file.text());
  };
  return (
    <>
      <p className="small muted">{t('env.import.lede')}</p>
      <div className="row wrap">
        <label className="btn btn-sm">
          <Icon name="upload" size={14} />
          {t('env.import.file')}
          <input
            type="file"
            className="sr-only"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void read(file);
              event.target.value = '';
            }}
          />
        </label>
        {!open ? (
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setWriting(true)}>
            <Icon name="edit" size={14} />
            {t('env.import.edit')}
          </button>
        ) : null}
        {draft.text ? (
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => {
              onDraft({ text: '', types: {}, skipped: {}, overwrite: false });
              setWriting(true);
            }}
          >
            {t('env.import.clear')}
          </button>
        ) : null}
      </div>
      {open ? (
        <textarea
          className="textarea"
          rows={rows.length ? 6 : 8}
          value={draft.text}
          spellCheck={false}
          autoComplete="off"
          autoFocus
          placeholder={'LOG_LEVEL=info\nDATABASE_URL=postgres://…'}
          aria-label={t('env.import.text')}
          onChange={(event) => onDraft({ ...draft, text: event.target.value })}
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            const file = event.dataTransfer.files?.[0];
            if (!file) return;
            event.preventDefault();
            void read(file);
          }}
          onPaste={(event) => {
            const { value, selectionStart, selectionEnd } = event.currentTarget;
            const text = withPasted(value, selectionStart, selectionEnd, event.clipboardData.getData('text'));
            if (text === null) return;
            event.preventDefault();
            take(text);
          }}
        />
      ) : null}
      {unread.length ? <p className="error-text xs">{t('env.import.invalid', { lines: unread.slice(0, 10).join(', ') })}</p> : null}
      {rows.length ? (
        <RowList rows={rows} draft={draft} onDraft={(choices) => onDraft({ ...draft, ...choices })} detail={(row) => (kindOf(row.type) === 'secret' ? literal(HIDDEN) : row.value ? literal(row.value) : t('env.value.empty'))}>
          {(row) => (
            <SelectBox className="select select-sm" aria-label={t('env.entry.type')} value={row.type} onChange={(event) => onDraft({ ...draft, types: { ...draft.types, [row.key]: event.target.value as EntryType } })}>
              {ENTRY_TYPES.map((type) => (
                <option key={type} value={type} disabled={!mayWrite(rights, type)}>
                  {t(`env.type.${type}`)}
                </option>
              ))}
            </SelectBox>
          )}
        </RowList>
      ) : null}
    </>
  );
}

function CopyPart({ rights, sources, draft, rows, same, onDraft }: { rights: EnvironmentRights; sources: readonly EnvironmentView[]; draft: CopyDraft; rows: readonly CopyRow[]; same: number; onDraft: (draft: CopyDraft) => void }) {
  const t = useTranslator();
  const source = sources.find((item) => item.id === draft.from) ?? null;
  return (
    <>
      <div className="field">
        <label htmlFor="env-copy-from">{t('env.copy.from')}</label>
        <SelectBox id="env-copy-from" className="select" value={draft.from} onChange={(event) => onDraft({ from: event.target.value, secrets: false, skipped: {}, overwrite: false })}>
          {sources.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </SelectBox>
        <span className="xs muted">{t('env.copy.lede')}</span>
      </div>
      <CopySecrets rights={rights} source={source} on={draft.secrets} onChange={(secrets) => onDraft({ ...draft, secrets })} />
      {rows.length ? (
        <RowList rows={rows} draft={draft} onDraft={(choices) => onDraft({ ...draft, ...choices })} detail={(row) => (row.named ? t('env.copy.nameOnly') : row.kind === 'secret' ? literal(HIDDEN) : row.value ? literal(row.value) : t('env.value.empty'))}>
          {(row) => (
            <span className="row xs muted">
              <Icon name={TYPE_ICON[row.type]} size={13} />
              {t(`env.type.${row.type}`)}
            </span>
          )}
        </RowList>
      ) : (
        <p className="small muted">{t('env.copy.nothing', { name: source?.name ?? '' })}</p>
      )}
      {same ? <p className="xs muted">{t('env.copy.same', { count: same })}</p> : null}
    </>
  );
}

export function ImportDialog({ data, environment, from, onClose, onDone }: { data: EnvironmentsData; environment: EnvironmentView; from: BringFrom; onClose: () => void; onDone: (flash: Flash) => void }) {
  const t = useTranslator();
  const sources = data.environments.filter((item) => item.id !== environment.id && item.entries.length);
  const [chosen, setChosen] = useState<BringFrom>(from);
  const [file, setFile] = useState<FileDraft>({ text: '', types: {}, skipped: {}, overwrite: false });
  const [copy, setCopy] = useState<CopyDraft>({ from: sources[0]?.id ?? '', secrets: false, skipped: {}, overwrite: false });
  const change = useChange(data, environment, onDone);
  const way = sources.length ? chosen : 'file';
  const source = data.environments.find((item) => item.id === copy.from) ?? null;
  const read = useMemo(() => fileRows(environment, data.rights, file), [environment, data.rights, file]);
  const offered = useMemo(() => (source ? copyRows(source, environment, data.rights, copy) : { rows: [], same: 0 }), [source, environment, data.rights, copy]);
  const count = way === 'file' ? read.rows.filter((row) => moves(row, file.overwrite)).length : offered.rows.filter((row) => moves(row, copy.overwrite)).length;
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={t('env.import.title', { name: environment.name })}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <SubmitButton pending={change.pending} disabled={!count} asks={change.asks} icon={way === 'file' ? 'upload' : 'copy'} onClick={() => change.run(way === 'file' ? fileChange(read.rows, file.overwrite) : copyChange(offered.rows, copy))}>
            {way === 'file' ? t('env.import.submit', { count }) : t('env.copy.submit', { count })}
          </SubmitButton>
        </>
      }
    >
      <div className="stack">
        {sources.length ? (
          <Segmented
            value={way}
            onChange={(next) => {
              change.setFailure(null);
              setChosen(next);
            }}
            options={[
              { value: 'file', label: t('env.import.from.file') },
              { value: 'copy', label: t('env.import.from.copy') },
            ]}
          />
        ) : null}
        {way === 'file' ? (
          <FilePart rights={data.rights} draft={file} rows={read.rows} invalid={read.invalid} onDraft={setFile} onFailure={(error) => change.setFailure(error ? { error } : null)} />
        ) : (
          <CopyPart rights={data.rights} sources={sources} draft={copy} rows={offered.rows} same={offered.same} onDraft={setCopy} />
        )}
        <ApprovalFields environment={environment} owner={data.rights.owner} value={change.options} onChange={change.setOptions} />
        <ErrorLine {...(change.failure ?? { error: null })} />
      </div>
    </Modal>
  );
}
