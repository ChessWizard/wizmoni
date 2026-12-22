'use client';

import { useMemo, useState } from 'react';
import type { EntryView, EnvironmentView, EnvironmentsData } from '@/services/environments/view';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { CopyButton, Segmented } from '@/shared/ui/interactive';
import { Chip } from '@/shared/ui/primitives';
import { EntryDialog } from './entry-dialog';
import type { Flash } from './env-bits';
import { StageChip, StageDot, TYPE_ICON, needsAttention, useAgo } from './env-bits';
import { ImportDialog } from './import-dialog';

type Filter = 'all' | 'variable' | 'secret' | 'attention' | 'waiting';

const pendingPlaces = (entry: EntryView) => entry.places.filter((place) => !place.current).length;

export function EntryChips({ entry }: { entry: EntryView }) {
  const t = useTranslator();
  const format = useFormat();
  return (
    <>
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
  if (entry.version === 0) return <span className="faint">{t('env.value.none')}</span>;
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

function EntryRow({ entry, onOpen }: { entry: EntryView; onOpen: () => void }) {
  const t = useTranslator();
  const ago = useAgo();
  const waiting = pendingPlaces(entry);
  return (
    <li className="env-row">
      <button type="button" className="env-row-key" onClick={onOpen}>
        <span className="env-type" data-kind={entry.kind} title={t(`env.type.${entry.type}`)}>
          <Icon name={TYPE_ICON[entry.type]} size={14} />
        </span>
        <span className="env-row-name">
          <span className="mono break">{entry.key}</span>
          {entry.note ? <span className="xs muted trunc">{entry.note}</span> : null}
        </span>
      </button>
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

function Compare({ data, onOpen }: { data: EnvironmentsData; onOpen: (environment: EnvironmentView, entry: EntryView | string) => void }) {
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
  const canAdd = data.rights.operate || data.rights.secretsOperate;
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
                        <button type="button" className="env-cell" onClick={() => onOpen(environment, cell)}>
                          <ValueText entry={cell} />
                          {cell.kind === 'secret' && cell.twins.length ? <span className="xs muted">{t('env.compare.twin', { names: cell.twins.join(', ') })}</span> : null}
                        </button>
                      ) : canAdd ? (
                        <button type="button" className="btn btn-sm btn-ghost" onClick={() => onOpen(environment, row.key)}>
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
  const [dialog, setDialog] = useState<{ environment: EnvironmentView; entry: EntryView | null; key: string } | null>(null);
  const [importing, setImporting] = useState(false);
  const canAdd = data.rights.operate || data.rights.secretsOperate;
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
  const openDialog = dialog ? (
    <EntryDialog
      key={`${dialog.environment.id}:${dialog.entry?.id ?? dialog.key}`}
      data={data}
      environment={data.environments.find((item) => item.id === dialog.environment.id) ?? dialog.environment}
      entry={dialog.entry}
      presetKey={dialog.key}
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
          {canAdd ? (
            <button type="button" className="btn" onClick={() => setImporting(true)}>
              <Icon name="upload" size={15} />
              {t('env.import.open')}
            </button>
          ) : null}
          {canAdd ? (
            <button type="button" className="btn btn-primary" onClick={() => setDialog({ environment, entry: null, key: '' })}>
              <Icon name="plus" size={15} />
              {t('env.entry.new')}
            </button>
          ) : null}
        </div>
      </div>
      {mode === 'compare' ? (
        <Compare data={data} onOpen={(target, entry) => setDialog(typeof entry === 'string' ? { environment: target, entry: null, key: entry } : { environment: target, entry, key: entry.key })} />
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
          </div>
          {shown.length ? (
            <ul className="env-list">
              {shown.map((entry) => (
                <EntryRow key={entry.id} entry={entry} onOpen={() => setDialog({ environment, entry, key: entry.key })} />
              ))}
            </ul>
          ) : (
            <div className="env-none">
              <p className="muted">{environment.entries.length ? t('env.none.filtered') : t('env.none.values')}</p>
              {!environment.entries.length && canAdd ? <p className="small muted">{t('env.none.hint')}</p> : null}
            </div>
          )}
          {environment.hiddenSecrets ? <p className="xs muted env-foot">{t('env.hiddenSecrets', { count: environment.hiddenSecrets })}</p> : null}
        </section>
      )}
      {openDialog}
      {importing ? (
        <ImportDialog
          data={data}
          environment={environment}
          onClose={() => setImporting(false)}
          onDone={(flash) => {
            setImporting(false);
            onFlash(flash);
          }}
        />
      ) : null}
    </>
  );
}
