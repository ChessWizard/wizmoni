'use client';

import type { ComputedColumn, ComputedError, ExtraSource, JoinKey, KeySuggestion } from '@/core/dashboards/combine';
import { BUCKETS, COMBINE_MODES, JOIN_TYPES, MAX_COMPUTED, MAX_EXTRA_SOURCES, MAX_JOIN_KEYS, joinSchema, nextAlias } from '@/core/dashboards/combine';
import type { QueryDefinition, Widget, WidgetOf } from '@/core/dashboards/model';
import type { PartInfo } from '@/services/dashboards/query';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { FieldLabel } from '@/shared/ui/help-tip';
import { Icon } from '@/shared/ui/icons';
import { SelectBox } from '@/shared/ui/select-box';
import type { DashboardSources } from './labels';
import type { WidgetProject } from './widget-content';
import { DEFAULT_QUERY, SourcePicker } from './source-picker';

function leftColumns(parts: readonly PartInfo[], upTo: number): string[] {
  const out: string[] = [];
  parts.slice(0, upTo).forEach((part, index) => {
    for (const column of part.columns) out.push(index === 0 ? column : `${part.alias}.${column}`);
  });
  return out;
}

function KeyRow({
  id,
  value,
  left,
  right,
  onChange,
  onRemove,
}: {
  id: string;
  value: JoinKey;
  left: string[];
  right: string[];
  onChange: (next: JoinKey) => void;
  onRemove: () => void;
}) {
  const t = useTranslator();
  const options = (list: string[], chosen: string) => (list.includes(chosen) || !chosen ? list : [chosen, ...list]);
  return (
    <div className="combine-key">
      <SelectBox id={`${id}-left`} className="select" aria-label={t('dashboards.combine.leftColumn')} value={value.left} onChange={(event) => onChange({ ...value, left: event.target.value })}>
        {!value.left ? <option value="">{t('dashboards.combine.pickColumn')}</option> : null}
        {options(left, value.left).map((key) => (
          <option key={key} value={key}>
            {key}
          </option>
        ))}
      </SelectBox>
      <span className="faint">=</span>
      <SelectBox id={`${id}-right`} className="select" aria-label={t('dashboards.combine.rightColumn')} value={value.right} onChange={(event) => onChange({ ...value, right: event.target.value })}>
        {!value.right ? <option value="">{t('dashboards.combine.pickColumn')}</option> : null}
        {options(right, value.right).map((key) => (
          <option key={key} value={key}>
            {key}
          </option>
        ))}
      </SelectBox>
      <button type="button" className="btn btn-sm btn-ghost" aria-label={t('dashboards.combine.removeKey')} title={t('dashboards.combine.removeKey')} onClick={onRemove}>
        <Icon name="x" size={14} />
      </button>
    </div>
  );
}

function Suggestions({ items, onPick }: { items: KeySuggestion[]; onPick: (item: KeySuggestion) => void }) {
  const t = useTranslator();
  if (!items.length) return null;
  return (
    <div className="combine-suggest">
      <span className="xs faint">{t('dashboards.combine.suggested')}</span>
      {items.map((item) => (
        <button key={`${item.left}|${item.right}`} type="button" className="chip chip-button" onClick={() => onPick(item)} title={t('dashboards.combine.suggestHint')}>
          <span className="mono xs">
            {item.left} = {item.right}
          </span>
          <span className="xs faint">{t('dashboards.combine.overlap', { pct: Math.round(item.overlap * 100) })}</span>
        </button>
      ))}
    </div>
  );
}

function SourceCard({
  project,
  sources,
  source,
  index,
  mode,
  part,
  left,
  help,
  helpLabel,
  onChange,
  onRemove,
}: {
  project: WidgetProject;
  sources: DashboardSources;
  source: ExtraSource;
  index: number;
  mode: QueryDefinition['combine'];
  part: PartInfo | undefined;
  left: string[];
  help: (key: string) => string;
  helpLabel: string;
  onChange: (next: ExtraSource, run: boolean) => void;
  onRemove: () => void;
}) {
  const t = useTranslator();
  const id = `widget-source-${index}`;
  const join = source.join;
  const setJoin = (patch: Partial<ExtraSource['join']>, run = true) => onChange({ ...source, join: { ...join, ...patch } }, run);
  const right = part?.columns ?? [];
  const note = part?.note ?? null;

  return (
    <div className="combine-source">
      <div className="combine-source-head">
        <span className="combine-alias mono">{source.alias}</span>
        <span className="small grow">{t('dashboards.combine.sourceTitle', { alias: source.alias })}</span>
        <button type="button" className="btn btn-sm btn-ghost" onClick={onRemove}>
          <Icon name="trash" size={14} />
          {t('dashboards.combine.removeSource')}
        </button>
      </div>
      <SourcePicker
        project={project}
        sources={sources}
        value={source}
        idPrefix={id}
        help={help}
        helpLabel={helpLabel}
        onChange={(patch, runnable) => {
          const switched = 'resourceId' in patch || 'query' in patch;
          onChange({ ...source, ...patch, ...(switched ? { join: { ...join, keys: [] }, rename: {} } : {}) }, switched ? runnable : false);
        }}
        onRun={(params) => onChange({ ...source, params }, true)}
      />

      {mode === 'join' ? (
        <div className="field">
          <FieldLabel htmlFor={`${id}-join`} help={help('combineJoin')} helpLabel={helpLabel}>
            {t('dashboards.combine.matchLabel')}
          </FieldLabel>
          <div className="form-grid">
            <SelectBox id={`${id}-join`} className="select" value={join.type} onChange={(event) => setJoin({ type: event.target.value as ExtraSource['join']['type'] })}>
              {JOIN_TYPES.map((type) => (
                <option key={type} value={type}>
                  {t(`dashboards.combine.join.${type}` as MessageKey)}
                </option>
              ))}
            </SelectBox>
            <SelectBox id={`${id}-bucket`} className="select" aria-label={t('dashboards.combine.bucket')} value={String(join.bucketSec)} onChange={(event) => setJoin({ bucketSec: Number(event.target.value) })}>
              {BUCKETS.map((bucket) => (
                <option key={bucket} value={bucket}>
                  {t(`dashboards.combine.bucket.${bucket}` as MessageKey)}
                </option>
              ))}
            </SelectBox>
          </div>
          {join.keys.map((key, position) => (
            <KeyRow
              key={position}
              id={`${id}-key-${position}`}
              value={key}
              left={left}
              right={right}
              onChange={(next) => setJoin({ keys: join.keys.map((item, at) => (at === position ? next : item)) }, Boolean(next.left && next.right))}
              onRemove={() => setJoin({ keys: join.keys.filter((_, at) => at !== position) })}
            />
          ))}
          <div className="row wrap">
            {join.keys.length < MAX_JOIN_KEYS ? (
              <button type="button" className="btn btn-sm" onClick={() => setJoin({ keys: [...join.keys, { left: left[0] ?? '', right: right[0] ?? '' }] }, false)} disabled={!left.length || !right.length}>
                <Icon name="plus" size={14} />
                {t('dashboards.combine.addKey')}
              </button>
            ) : null}
            <label className="check">
              <input type="checkbox" checked={join.caseSensitive} onChange={(event) => setJoin({ caseSensitive: event.target.checked })} />
              <span>{t('dashboards.combine.caseSensitive')}</span>
            </label>
          </div>
          <Suggestions items={part?.suggestions ?? []} onPick={(item) => setJoin({ keys: [{ left: item.left, right: item.right }], bucketSec: item.time ? Math.max(join.bucketSec, item.bucketSec) : join.bucketSec })} />
          {note?.missingKeys.length ? <span className="error-text small">{t('dashboards.combine.missingKeys', { columns: note.missingKeys.join(', ') })}</span> : null}
          {note?.needsKeys && !join.keys.length ? <span className="hint">{t('dashboards.combine.needsKeys')}</span> : null}
          {note && note.matched !== null ? <span className="hint">{t('dashboards.combine.matched', { rows: note.rows, matched: note.matched, unmatched: note.unmatched ?? 0 })}</span> : null}
        </div>
      ) : (
        <details className="column-details">
          <summary>{t('dashboards.combine.rename')}</summary>
          <span className="hint">{t('dashboards.combine.renameHint')}</span>
          {right.map((column) => (
            <div key={column} className="combine-rename">
              <span className="mono xs">{column}</span>
              <input
                className="input mono"
                aria-label={t('dashboards.combine.renameTo', { column })}
                defaultValue={source.rename[column] ?? ''}
                placeholder={column}
                onBlur={(event) => {
                  const next = { ...source.rename };
                  const text = event.target.value.trim();
                  if (text && text !== column) next[column] = text;
                  else delete next[column];
                  onChange({ ...source, rename: next }, true);
                }}
              />
            </div>
          ))}
        </details>
      )}
    </div>
  );
}

function ComputedFields({ items, errors, help, helpLabel, onChange }: { items: ComputedColumn[]; errors: ComputedError[]; help: (key: string) => string; helpLabel: string; onChange: (next: ComputedColumn[], run: boolean) => void }) {
  const t = useTranslator();
  return (
    <div className="field">
      <FieldLabel help={help('combineComputed')} helpLabel={helpLabel}>
        {t('dashboards.combine.computed')}
      </FieldLabel>
      {items.map((item, position) => {
        const problem = errors.find((error) => error.key === item.key);
        return (
          <div key={position} className="stack-xs">
            <div className="combine-computed">
              <input className="input" aria-label={t('dashboards.combine.computedName')} placeholder={t('dashboards.combine.computedName')} defaultValue={item.key} onBlur={(event) => onChange(items.map((entry, at) => (at === position ? { ...entry, key: event.target.value.trim() } : entry)), true)} />
              <input className="input mono grow" aria-label={t('dashboards.combine.computedExpr')} placeholder="{b.errors} / {requests} * 100" defaultValue={item.expr} onBlur={(event) => onChange(items.map((entry, at) => (at === position ? { ...entry, expr: event.target.value.trim() } : entry)), true)} />
              <button type="button" className="btn btn-sm btn-ghost" aria-label={t('dashboards.combine.removeComputed')} title={t('dashboards.combine.removeComputed')} onClick={() => onChange(items.filter((_, at) => at !== position), true)}>
                <Icon name="x" size={14} />
              </button>
            </div>
            {problem ? <span className="error-text small">{t(problem.error as MessageKey, { columns: problem.columns.join(', ') })}</span> : null}
          </div>
        );
      })}
      {items.length < MAX_COMPUTED ? (
        <button type="button" className="btn btn-sm" onClick={() => onChange([...items, { key: `calc_${items.length + 1}`, expr: '' }], false)}>
          <Icon name="plus" size={14} />
          {t('dashboards.combine.addComputed')}
        </button>
      ) : null}
      <span className="hint">{t('dashboards.combine.computedHint')}</span>
    </div>
  );
}

export function CombineFields({
  project,
  sources,
  draft,
  definition,
  parts,
  computedErrors,
  help,
  helpLabel,
  update,
  onRun,
}: {
  project: WidgetProject;
  sources: DashboardSources;
  draft: WidgetOf<'query'>;
  definition: QueryDefinition;
  parts: PartInfo[];
  computedErrors: ComputedError[];
  help: (key: string) => string;
  helpLabel: string;
  update: (patch: Partial<Widget>) => void;
  onRun: (definition: QueryDefinition | null) => void;
}) {
  const t = useTranslator();
  const extra = draft.sources ?? [];
  const computed = draft.computed ?? [];
  const mode = draft.combine ?? 'join';
  const runnable = (list: ExtraSource[]) => Boolean(draft.query) && list.every((source) => source.query);

  const setSources = (next: ExtraSource[], run: boolean) => {
    update({ sources: next } as Partial<Widget>);
    if (run && runnable(next)) onRun({ ...definition, sources: next });
  };
  const addSource = () => {
    const resource = sources.resources.find((item) => item.id !== draft.resourceId) ?? sources.resources[0];
    const alias = nextAlias([draft.alias ?? 'a', ...extra.map((source) => source.alias)]);
    const query = DEFAULT_QUERY[resource?.kind ?? ''] ?? '';
    setSources([...extra, { alias, resourceId: resource?.id ?? '', query, params: {}, member: null, join: joinSchema.parse({}), rename: {} }], Boolean(query));
  };

  return (
    <div className="combine">
      {extra.length ? (
        <div className="field">
          <FieldLabel help={help('combineMode')} helpLabel={helpLabel}>
            {t('dashboards.combine.modeLabel')}
          </FieldLabel>
          <div className="query-views" role="radiogroup" aria-label={t('dashboards.combine.modeLabel')}>
            {COMBINE_MODES.map((item) => (
              <button
                key={item}
                type="button"
                role="radio"
                aria-checked={mode === item}
                className={cn('query-view-btn', mode === item && 'is-on')}
                onClick={() => {
                  update({ combine: item } as Partial<Widget>);
                  if (runnable(extra)) onRun({ ...definition, combine: item });
                }}
              >
                <Icon name={item === 'join' ? 'link' : 'layers'} size={15} />
                <span>{t(`dashboards.combine.mode.${item}` as MessageKey)}</span>
              </button>
            ))}
          </div>
          <span className="hint">{t(`dashboards.combine.mode.${mode}.hint` as MessageKey, { alias: draft.alias ?? 'a' })}</span>
        </div>
      ) : null}

      {extra.map((source, index) => (
        <SourceCard
          key={source.alias}
          project={project}
          sources={sources}
          source={source}
          index={index}
          mode={mode}
          part={parts.find((part) => part.alias === source.alias)}
          left={leftColumns(parts, index + 1)}
          help={help}
          helpLabel={helpLabel}
          onChange={(next, run) => setSources(extra.map((item, at) => (at === index ? next : item)), run)}
          onRemove={() => setSources(extra.filter((_, at) => at !== index), true)}
        />
      ))}

      <div className="row wrap">
        {extra.length < MAX_EXTRA_SOURCES ? (
          <button type="button" className="btn btn-sm" onClick={addSource} disabled={!sources.resources.length}>
            <Icon name="plus" size={14} />
            {t('dashboards.combine.addSource')}
          </button>
        ) : null}
        {!extra.length ? <span className="hint">{t('dashboards.combine.addSourceHint')}</span> : null}
      </div>

      <ComputedFields
        items={computed}
        errors={computedErrors}
        help={help}
        helpLabel={helpLabel}
        onChange={(next, run) => {
          update({ computed: next } as Partial<Widget>);
          const ready = next.filter((item) => item.key && item.expr);
          if (run && draft.query) onRun({ ...definition, computed: ready });
        }}
      />
    </div>
  );
}
