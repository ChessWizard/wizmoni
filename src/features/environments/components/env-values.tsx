'use client';

import { useMemo, useState } from 'react';
import type { EntryView, EnvironmentView, EnvironmentsData } from '@/services/environments/view';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { downloadText } from '@/shared/lib/download';
import { useFormat } from '@/shared/lib/format';
import { DownloadMenu } from '@/shared/ui/download-menu';
import { Icon } from '@/shared/ui/icons';
import { CopyButton, Segmented } from '@/shared/ui/interactive';
import { Chip } from '@/shared/ui/primitives';
import { exampleText } from '../bring';
import type { EntryPreset } from './entry-dialog';
import { EntryDialog } from './entry-dialog';
import type { Flash } from './env-bits';
import { StageChip, StageDot, TYPE_ICON, needsAttention, useAgo } from './env-bits';
import type { BringFrom } from './import-dialog';
import { ImportDialog } from './import-dialog';
import { RemoveDialog } from './remove-dialog';

type Filter = 'all' | 'variable' | 'secret' | 'attention' | 'waiting';

const pendingPlaces = (entry: EntryView) => entry.places.filter((place) => !place.current).length;

export function EntryChips({ entry }: { entry: EntryView }) {
  const t = useTranslator();
  const format = useFormat();
  return (
    <>
      {entry.version === 0 ? <Chip tone="warn">{t('env.value.waits')}</Chip> : null}
      {entry.age === 'expired' ? <Chip tone="crit">{t('env.age.expired')}</Chip> : null}
      {entry.age === 'expiring' ? <Chip tone="warn">{t('env.age.expiring', { date: format.date(entry.expiresAt, 'UTC') })}</Chip> : null}
      {entry.age === 'rotate' ? <Chip tone="warn">{t('env.age.rotate')}</Chip> : null}
      {entry.warnings.map((warning) => (
        <Chip key={warning} tone="warn" title={t(`env.warn.${warning}Hint`)}>
          {t(`env.warn.${warning}`)}
        </Chip>
      ))}
    </>
  );
}

function ValueText({ entry }: { entry: EntryView }) {
  const t = useTranslator();
  if (entry.version === 0) return <span className="small faint">{t('env.value.none')}</span>;
  if (entry.kind === 'variable') {
    return entry.value ? (
      <code className="env-plain" title={entry.value}>
        {entry.value}
      </code>
    ) : (
      <span className="faint">{t('env.value.empty')}</span>
    );
  }
  return (
    <span className="env-secret">
      <span aria-label={t('env.value.hidden')}>••••••••</span>
      {entry.hint ? <span className="xs muted trunc">{entry.hint}</span> : null}
    </span>
  );
}

function EntryRow({ entry, pick, onOpen }: { entry: EntryView; pick: { on: boolean; allowed: boolean; onPick: (on: boolean) => void } | null; onOpen: () => void }) {
  const t = useTranslator();
  const ago = useAgo();
  const waiting = pendingPlaces(entry);
  return (
    <li className={cn('env-row', pick?.on && 'is-on')}>
      <div className="env-row-lead">
        {pick ? <input type="checkbox" checked={pick.on} disabled={!pick.allowed} aria-label={entry.key} onChange={(event) => pick.onPick(event.target.checked)} /> : null}
        <button type="button" className="env-row-key" onClick={onOpen}>
          <span className="env-type" data-kind={entry.kind} title={t(`env.type.${entry.type}`)}>
            <Icon name={TYPE_ICON[entry.type]} size={14} />
          </span>
          <span className="env-row-name">
            <span className="mono break">{entry.key}</span>
            {entry.note ? <span className="xs muted trunc">{entry.note}</span> : null}
          </span>
        </button>
      </div>
      <div className="env-row-value">
        <ValueText entry={entry} />
        {entry.kind === 'variable' && entry.value ? <CopyButton text={entry.value} label="" /> : null}
      </div>
      <div className="env-row-state">
        <EntryChips entry={entry} />
        {entry.places.length ? <Chip tone={waiting ? 'info' : 'ok'}>{waiting ? t('env.places.waiting', { done: entry.places.length - waiting, total: entry.places.length }) : t('env.places.done', { count: entry.places.length })}</Chip> : null}
      </div>
      <div className="env-row-when xs muted">
        <span>{ago(entry.changedAt)}</span>
        {entry.changedBy ? <span className="trunc">{entry.changedBy}</span> : null}
      </div>
    </li>
  );
}

/** A missing value starts as another environment has it: its kind, its note and, when it is a plain setting, its value. */
function presetOf(key: string, cells: readonly (EntryView | null)[]): EntryPreset {
  const model = cells.find((cell) => cell !== null && cell.version > 0) ?? cells.find((cell) => cell !== null);
  return { key, type: model?.type ?? null, value: model?.kind === 'variable' ? (model.value ?? '') : '', note: model?.note ?? '' };
}

function Compare({ data, onOpen }: { data: EnvironmentsData; onOpen: (environment: EnvironmentView, entry: EntryView | null, preset: EntryPreset | null) => void }) {
  const t = useTranslator();
  const [onlyDifferent, setOnlyDifferent] = useState(false);
  const rows = useMemo(() => {
    const keys = [...new Set(data.environments.flatMap((environment) => environment.entries.map((entry) => entry.key)))].sort();
    return keys.map((key) => {
      const cells = data.environments.map((environment) => environment.entries.find((entry) => entry.key === key) ?? null);
      const present = cells.filter((cell) => cell !== null);
      const missing = cells.length - present.length;
      const same = missing === 0 && present.every((cell) => cell.twins.length === data.environments.length - 1);
      return { key, cells, missing, same };
    });
  }, [data.environments]);
  const shown = onlyDifferent ? rows.filter((row) => !row.same) : rows;
  const mayAdd = (cells: readonly (EntryView | null)[]) => (cells.some((cell) => cell?.kind === 'secret') ? data.rights.secretValues : data.rights.values);
  return (
    <section className="panel env-compare">
      <header className="panel-head">
        <h3>
          <Icon name="columns" size={16} />
          {t('env.compare.title')}
        </h3>
        <label className="check">
          <input type="checkbox" checked={onlyDifferent} onChange={(event) => setOnlyDifferent(event.target.checked)} />
          {t('env.compare.onlyDifferent')}
        </label>
      </header>
      <div className="table-wrap">
        <table className="table compact">
          <thead>
            <tr>
              <th>{t('env.column.key')}</th>
              {data.environments.map((environment) => (
                <th key={environment.id} className="as-is">
                  <span className="row">
                    <StageDot stage={environment.stage} />
                    {environment.name}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => (
              <tr key={row.key}>
                <th scope="row" className="mono as-is">
                  {row.key}
                  {row.same ? <span className="xs faint"> · {t('env.compare.same')}</span> : null}
                </th>
                {row.cells.map((cell, index) => {
                  const environment = data.environments[index];
                  return (
                    <td key={environment.id} className={cn(!cell && 'is-missing')}>
                      {cell ? (
                        <button type="button" className="env-cell" onClick={() => onOpen(environment, cell, null)}>
                          <ValueText entry={cell} />
                          {cell.kind === 'secret' && cell.twins.length ? <span className="xs muted">{t('env.compare.twin', { names: cell.twins.join(', ') })}</span> : null}
                        </button>
                      ) : mayAdd(row.cells) ? (
                        <button type="button" className="btn btn-sm btn-ghost" onClick={() => onOpen(environment, null, presetOf(row.key, row.cells))}>
                          <Icon name="plus" size={13} />
                          {t('env.compare.missing')}
                        </button>
                      ) : (
                        <span className="faint">{t('env.compare.missing')}</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {!shown.length ? <p className="small muted env-none">{t('env.compare.none')}</p> : null}
      </div>
    </section>
  );
}

export function EnvValues({ data, environment, onFlash, onEdit }: { data: EnvironmentsData; environment: EnvironmentView; onFlash: (flash: Flash) => void; onEdit: (() => void) | null }) {
  const t = useTranslator();
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<'list' | 'compare'>('list');
  const [dialog, setDialog] = useState<{ environment: EnvironmentView; entry: EntryView | null; preset: EntryPreset | null } | null>(null);
  const [bringing, setBringing] = useState<BringFrom | null>(null);
  const [picked, setPicked] = useState<readonly string[] | null>(null);
  const [removing, setRemoving] = useState(false);
  const canAdd = data.rights.values || data.rights.secretValues;
  const canDelete = data.rights.values || data.rights.secretDelete;
  const mayDelete = (entry: EntryView) => (entry.kind === 'secret' ? data.rights.secretDelete : data.rights.values);
  const chosen = environment.entries.filter((entry) => picked?.includes(entry.id));
  const counts: Record<Filter, number> = {
    all: environment.entries.length,
    variable: environment.entries.filter((entry) => entry.kind === 'variable').length,
    secret: environment.entries.filter((entry) => entry.kind === 'secret').length,
    attention: environment.entries.filter(needsAttention).length,
    waiting: environment.entries.filter((entry) => pendingPlaces(entry) > 0).length,
  };
  const text = query.trim().toLowerCase();
  const shown = environment.entries.filter((entry) => {
    if (text && !`${entry.key} ${entry.note} ${entry.hint} ${entry.value ?? ''}`.toLowerCase().includes(text)) return false;
    if (filter === 'attention') return needsAttention(entry);
    if (filter === 'waiting') return pendingPlaces(entry) > 0;
    return filter === 'all' || entry.kind === filter;
  });
  const removable = shown.filter(mayDelete);
  const others = data.environments.some((item) => item.id !== environment.id && item.entries.length);
  const add = () => setDialog({ environment, entry: null, preset: null });
  const openDialog = dialog ? (
    <EntryDialog
      key={`${dialog.environment.id}:${dialog.entry?.id ?? dialog.preset?.key ?? ''}`}
      data={data}
      environment={data.environments.find((item) => item.id === dialog.environment.id) ?? dialog.environment}
      entry={dialog.entry}
      preset={dialog.preset}
      onClose={() => setDialog(null)}
      onDone={(flash) => {
        setDialog(null);
        onFlash(flash);
      }}
    />
  ) : null;
  return (
    <>
      <div className="env-tools">
        <div className="env-tools-left">
          <StageChip stage={environment.stage} />
          {environment.protected ? (
            <Chip tone="accent" title={t('env.field.protectedHint')}>
              <Icon name="lock" size={12} />
              {t('env.protected')}
            </Chip>
          ) : null}
          {environment.description ? <span className="small muted">{environment.description}</span> : null}
        </div>
        <div className="row wrap">
          {data.environments.length > 1 ? (
            <Segmented
              value={mode}
              onChange={setMode}
              options={[
                { value: 'list', label: t('env.mode.list') },
                { value: 'compare', label: t('env.mode.compare') },
              ]}
            />
          ) : null}
          {onEdit ? (
            <button type="button" className="btn" onClick={onEdit}>
              <Icon name="settings" size={15} />
              {t('env.edit.open')}
            </button>
          ) : null}
          {canAdd && environment.entries.length ? (
            <button type="button" className="btn" onClick={() => setBringing('file')}>
              <Icon name="upload" size={15} />
              {t('env.import.open')}
            </button>
          ) : null}
          {canAdd && environment.entries.length ? (
            <button type="button" className="btn btn-primary" onClick={add}>
              <Icon name="plus" size={15} />
              {t('env.entry.new')}
            </button>
          ) : null}
        </div>
      </div>
      {mode === 'compare' ? (
        <Compare data={data} onOpen={(target, entry, preset) => setDialog({ environment: target, entry, preset })} />
      ) : !environment.entries.length ? (
        <section className="panel env-first">
          <h3>{canAdd ? t('env.none.title', { name: environment.name }) : t('env.none.values')}</h3>
          {canAdd ? (
            <>
              <p className="small muted">{t('env.none.hint')}</p>
              <div className="row wrap">
                <button type="button" className="btn btn-primary" onClick={add}>
                  <Icon name="plus" size={15} />
                  {t('env.entry.new')}
                </button>
                <button type="button" className="btn" onClick={() => setBringing('file')}>
                  <Icon name="upload" size={15} />
                  {t('env.none.import')}
                </button>
                {others ? (
                  <button type="button" className="btn" onClick={() => setBringing('copy')}>
                    <Icon name="copy" size={15} />
                    {t('env.none.copy')}
                  </button>
                ) : null}
              </div>
            </>
          ) : null}
          {environment.hiddenSecrets ? <p className="xs muted">{t('env.hiddenSecrets', { count: environment.hiddenSecrets })}</p> : null}
        </section>
      ) : (
        <section className="panel env-values">
          <div className="env-filter">
            <label className="people-search">
              <Icon name="search" size={15} />
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('env.search')} aria-label={t('env.search')} />
            </label>
            <div className="people-filters" role="group" aria-label={t('env.filter.label')}>
              {(['all', 'variable', 'secret', 'attention', 'waiting'] as const).map((item) => (
                <button key={item} type="button" className={cn('filter-chip', filter === item && 'is-on')} aria-pressed={filter === item} onClick={() => setFilter(item)}>
                  {t(`env.filter.${item}`)}
                  <span className="filter-chip-count">{counts[item]}</span>
                </button>
              ))}
            </div>
            <div className="row env-filter-tools">
              {canDelete && !picked ? (
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setPicked([])}>
                  <Icon name="check" size={14} />
                  {t('env.select.open')}
                </button>
              ) : null}
              <DownloadMenu look="icon" title={t('env.example.download')} choices={[{ key: 'env', label: t('env.example.download'), get: () => downloadText(`${environment.key}.env.example`, exampleText(environment.entries)) }]} />
            </div>
          </div>
          {picked ? (
            <div className="env-picked">
              <label className="check">
                <input type="checkbox" checked={removable.length > 0 && removable.every((entry) => picked.includes(entry.id))} disabled={!removable.length} onChange={(event) => setPicked(event.target.checked ? [...new Set([...picked, ...removable.map((entry) => entry.id)])] : picked.filter((id) => !removable.some((entry) => entry.id === id)))} />
                {t('env.select.all')}
              </label>
              <span className="small muted">{t('env.select.count', { count: chosen.length })}</span>
              <span className="row env-foot-right">
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setPicked(null)}>
                  {t('common.cancel')}
                </button>
                <button type="button" className="btn btn-sm btn-danger" disabled={!chosen.length} onClick={() => setRemoving(true)}>
                  <Icon name="trash" size={14} />
                  {t('env.entry.delete')}
                </button>
              </span>
            </div>
          ) : null}
          {shown.length ? (
            <ul className="env-list">
              {shown.map((entry) => (
                <EntryRow
                  key={entry.id}
                  entry={entry}
                  pick={picked ? { on: picked.includes(entry.id), allowed: mayDelete(entry), onPick: (on) => setPicked(on ? [...picked, entry.id] : picked.filter((id) => id !== entry.id)) } : null}
                  onOpen={() => setDialog({ environment, entry, preset: null })}
                />
              ))}
            </ul>
          ) : (
            <p className="muted env-none">{t('env.none.filtered')}</p>
          )}
          {environment.hiddenSecrets ? <p className="xs muted env-foot">{t('env.hiddenSecrets', { count: environment.hiddenSecrets })}</p> : null}
        </section>
      )}
      {openDialog}
      {bringing ? (
        <ImportDialog
          data={data}
          environment={environment}
          from={bringing}
          onClose={() => setBringing(null)}
          onDone={(flash) => {
            setBringing(null);
            onFlash(flash);
          }}
        />
      ) : null}
      {removing ? (
        <RemoveDialog
          data={data}
          environment={environment}
          entries={chosen}
          onClose={() => setRemoving(false)}
          onDone={(flash) => {
            setRemoving(false);
            setPicked(null);
            onFlash(flash);
          }}
        />
      ) : null}
    </>
  );
}
