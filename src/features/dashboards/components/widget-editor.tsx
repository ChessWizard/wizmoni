'use client';

import { PRIMARY_ALIAS } from '@/core/dashboards/combine';
import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { BoardPeriod, QueryDefinition, Widget, WidgetHeight, WidgetKind, WidgetWidth } from '@/core/dashboards/model';
import { DEFAULT_SIZE, MAX_METRIC_KEYS, STAT_AGGREGATES, WIDGET_HEIGHTS, WIDGET_KINDS, WIDGET_WIDTHS, metricUnit, widgetSchema } from '@/core/dashboards/model';
import { groupMetrics } from '@/core/metrics/catalog';
import type { MessageKey } from '@/shared/i18n/translate';
import { hasKey } from '@/shared/i18n/translate';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { SERIES_COLORS } from '@/shared/ui/charts';
import { FieldLabel, HelpTip } from '@/shared/ui/help-tip';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { Modal, Segmented } from '@/shared/ui/interactive';
import { seriesKeysAction } from '@/features/reliability/actions';
import type { DashboardSources, MetricNames } from './labels';
import { metricText, sourceNames, useWidgetTitle } from './labels';
import type { WidgetProject } from './widget-content';
import { WidgetContent } from './widget-content';
import { DEFAULT_QUERY, QueryFields, preferredResource } from './query-editor';
import { definitionOf } from './query-widget';
import { InlineSkeleton } from '@/shared/ui/skeleton';
import { SelectBox } from '@/shared/ui/select-box';
import { usePeriodLabel } from './board-period';

export const KIND_ICON: Record<WidgetKind, IconName> = {
  metric: 'activity',
  stat: 'gauge',
  findings: 'insights',
  incidents: 'incident',
  slo: 'target',
  check: 'pulse',
  resources: 'resources',
  budget: 'coins',
  text: 'edit',
  query: 'database',
};

const BOARD_PX = 1180;
const ROW_PX = 140;
const GAP_PX = 16;

function blank(kind: WidgetKind, id: string, sources: DashboardSources): Widget {
  const base = { id, title: '', ...DEFAULT_SIZE[kind] };
  const resource = sources.resources[0]?.id ?? '';
  switch (kind) {
    case 'metric':
      return { ...base, kind, resourceId: resource, keys: [] };
    case 'stat':
      return { ...base, kind, resourceId: resource, key: '', aggregate: 'last', warn: null, crit: null, direction: 'above' };
    case 'findings':
      return { ...base, kind, resourceId: null, severity: 'all', limit: 6 };
    case 'incidents':
      return { ...base, kind, scope: 'active', limit: 6 };
    case 'slo':
      return { ...base, kind, sloId: sources.slos[0]?.id ?? '' };
    case 'check':
      return { ...base, kind, checkId: sources.checks[0]?.id ?? '' };
    case 'resources':
      return { ...base, kind, resourceIds: [] };
    case 'budget':
      return { ...base, kind, budgetId: sources.budgets[0]?.id ?? '' };
    case 'text':
      return { ...base, kind, markdown: '' };
    case 'query': {
      const preferred = preferredResource(sources);
      return {
        ...base,
        kind,
        resourceId: preferred?.id ?? '',
        query: DEFAULT_QUERY[preferred?.kind ?? ''] ?? '',
        params: {},
        member: null,
        alias: PRIMARY_ALIAS,
        sources: [],
        combine: 'join',
        computed: [],
        refresh: '5m',
        view: 'table',
        columns: [],
        wrap: false,
        x: null,
        y: [],
        split: null,
        aggregate: 'first',
        unit: 'auto',
        warn: null,
        crit: null,
        direction: 'above',
      };
    }
  }
}

function unavailable(kind: WidgetKind, sources: DashboardSources): MessageKey | null {
  if ((kind === 'metric' || kind === 'stat' || kind === 'query') && !sources.resources.length) return 'dashboards.editor.noResources';
  if (kind === 'slo' && !sources.slos.length) return 'dashboards.editor.noSlos';
  if (kind === 'check' && !sources.checks.length) return 'dashboards.editor.noChecks';
  if (kind === 'budget' && !sources.budgets.length) return 'dashboards.editor.noBudgets';
  return null;
}

function numberOrNull(text: string): number | null {
  if (!text.trim()) return null;
  const value = Number(text.replace(',', '.'));
  return Number.isFinite(value) ? value : null;
}

function useSeriesKeys(projectId: string, resourceId: string | null) {
  const [state, setState] = useState<{ resourceId: string | null; keys: string[]; error: string | null }>({ resourceId: null, keys: [], error: null });
  useEffect(() => {
    if (!resourceId) return;
    let live = true;
    seriesKeysAction(projectId, resourceId)
      .then((result) => {
        if (live) setState('keys' in result ? { resourceId, keys: result.keys, error: null } : { resourceId, keys: [], error: result.error });
      })
      .catch(() => {
        if (live) setState({ resourceId, keys: [], error: 'dashboards.editor.keysFailed' });
      });
    return () => {
      live = false;
    };
  }, [projectId, resourceId]);
  const loading = Boolean(resourceId) && state.resourceId !== resourceId;
  return { keys: state.resourceId === resourceId ? state.keys : [], error: state.resourceId === resourceId ? state.error : null, loading };
}

const PILLS = [
  { x: 12, y: 10, tone: 'ks-ok' },
  { x: 72, y: 10, tone: 'ks-ok' },
  { x: 132, y: 10, tone: 'ks-warn' },
  { x: 12, y: 30, tone: 'ks-ok' },
  { x: 72, y: 30, tone: 'ks-crit' },
  { x: 132, y: 30, tone: 'ks-ok' },
  { x: 12, y: 50, tone: 'ks-ok' },
  { x: 72, y: 50, tone: 'ks-ok' },
];

function SketchRows({ pill }: { pill: boolean }) {
  return (
    <>
      {[0, 1, 2].map((row) => (
        <g key={row}>
          <rect className={row === 0 ? 'ks-crit' : 'ks-warn'} x="12" y={10 + row * 19} width="4" height="13" rx="2" />
          <rect className="ks-text" x="24" y={14 + row * 19} width={[104, 84, 116][row]} height="6" rx="3" />
          <rect className={pill ? 'ks-accent' : 'ks-track'} x="160" y={14 + row * 19} width="28" height="6" rx="3" />
        </g>
      ))}
    </>
  );
}

function KindSketch({ kind }: { kind: WidgetKind }) {
  const body: Record<WidgetKind, ReactNode> = {
    metric: (
      <>
        <line className="ks-grid" x1="10" x2="190" y1="16" y2="16" />
        <line className="ks-grid" x1="10" x2="190" y1="34" y2="34" />
        <line className="ks-grid" x1="10" x2="190" y1="52" y2="52" />
        <path className="ks-area" d="M10 50 L40 42 L70 46 L100 28 L130 34 L160 18 L190 24 L190 64 L10 64 Z" />
        <path className="ks-line" d="M10 50 L40 42 L70 46 L100 28 L130 34 L160 18 L190 24" />
        <path className="ks-line is-2" d="M10 58 L40 55 L70 57 L100 48 L130 52 L160 44 L190 47" />
      </>
    ),
    stat: (
      <>
        <rect className="ks-strong" x="12" y="10" width="66" height="17" rx="3" />
        <rect className="ks-text" x="12" y="33" width="92" height="5" rx="2.5" />
        <path className="ks-area" d="M12 60 L40 54 L68 57 L96 47 L124 50 L152 41 L188 44 L188 66 L12 66 Z" />
        <path className="ks-line" d="M12 60 L40 54 L68 57 L96 47 L124 50 L152 41 L188 44" />
      </>
    ),
    findings: <SketchRows pill={false} />,
    incidents: <SketchRows pill />,
    slo: (
      <>
        <rect className="ks-ok" x="12" y="10" width="72" height="17" rx="3" />
        <rect className="ks-text" x="12" y="33" width="112" height="5" rx="2.5" />
        <rect className="ks-track" x="12" y="46" width="176" height="8" rx="4" />
        <rect className="ks-ok" x="12" y="46" width="122" height="8" rx="4" />
      </>
    ),
    check: (
      <>
        <circle className="ks-ok" cx="18" cy="15" r="5" />
        <rect className="ks-strong" x="30" y="11" width="84" height="8" rx="4" />
        <rect className="ks-strong" x="12" y="30" width="60" height="15" rx="3" />
        <rect className="ks-text" x="80" y="36" width="42" height="5" rx="2.5" />
        <rect className="ks-text" x="12" y="54" width="132" height="5" rx="2.5" />
      </>
    ),
    resources: (
      <>
        {PILLS.map((pill, index) => (
          <g key={index}>
            <rect className="ks-track" x={pill.x} y={pill.y} width="54" height="13" rx="6.5" />
            <circle className={pill.tone} cx={pill.x + 8} cy={pill.y + 6.5} r="3" />
          </g>
        ))}
      </>
    ),
    budget: (
      <>
        <rect className="ks-strong" x="12" y="10" width="64" height="17" rx="3" />
        <rect className="ks-text" x="84" y="16" width="42" height="6" rx="3" />
        <rect className="ks-track" x="12" y="36" width="176" height="8" rx="4" />
        <rect className="ks-warn" x="12" y="36" width="148" height="8" rx="4" />
        <rect className="ks-text" x="12" y="54" width="122" height="5" rx="2.5" />
      </>
    ),
    text: (
      <>
        <rect className="ks-strong" x="12" y="10" width="92" height="9" rx="3" />
        <rect className="ks-text" x="12" y="27" width="172" height="5" rx="2.5" />
        <rect className="ks-text" x="12" y="38" width="152" height="5" rx="2.5" />
        <rect className="ks-accent" x="12" y="49" width="62" height="5" rx="2.5" />
        <rect className="ks-text" x="12" y="60" width="122" height="5" rx="2.5" />
      </>
    ),
    query: (
      <>
        <rect className="ks-accent" x="12" y="9" width="30" height="7" rx="3" />
        <rect className="ks-text" x="47" y="10" width="74" height="5" rx="2.5" />
        <rect className="ks-text" x="126" y="10" width="38" height="5" rx="2.5" />
        <line className="ks-grid" x1="10" x2="190" y1="24" y2="24" />
        {[0, 1, 2].map((row) => (
          <g key={row}>
            <rect className="ks-text" x="12" y={31 + row * 13} width={[58, 46, 64][row]} height="5" rx="2.5" />
            <rect className="ks-text" x="86" y={31 + row * 13} width={[34, 42, 28][row]} height="5" rx="2.5" />
            <rect className="ks-strong" x={188 - [30, 44, 20][row]} y={30 + row * 13} width={[30, 44, 20][row]} height="7" rx="2" />
          </g>
        ))}
      </>
    ),
  };
  return (
    <svg className="kind-sketch" viewBox="0 0 200 72" aria-hidden="true">
      {body[kind]}
    </svg>
  );
}

function KeyPicker({
  projectId,
  resourceId,
  chosen,
  multiple,
  names,
  help,
  helpLabel,
  onChange,
}: {
  projectId: string;
  resourceId: string;
  chosen: string[];
  multiple: boolean;
  names: MetricNames;
  help: string;
  helpLabel: string;
  onChange: (keys: string[]) => void;
}) {
  const t = useTranslator();
  const locale = useLocale();
  const [filter, setFilter] = useState('');
  const { keys, error, loading } = useSeriesKeys(projectId, resourceId || null);
  const items = useMemo(() => [...new Set([...chosen, ...keys])].map((key) => metricText(locale, key, names)), [chosen, keys, locale, names]);
  const needle = filter.trim().toLowerCase();
  const shown = needle ? items.filter((item) => [item.key, item.label, item.hint, item.groupLabel].some((text) => text.toLowerCase().includes(needle))) : items;
  const groups = groupMetrics(shown);
  const units = new Set(chosen.map((key) => metricUnit(key)));
  return (
    <div className="field">
      <FieldLabel help={help} helpLabel={helpLabel}>
        {multiple ? t('dashboards.editor.keys', { max: MAX_METRIC_KEYS }) : t('dashboards.editor.key')}
      </FieldLabel>
      {chosen.length ? (
        <div className="key-chosen">
          {chosen.map((key, index) => (
            <span key={key} className="key-chip" title={key}>
              {multiple ? <i style={{ background: SERIES_COLORS[index % SERIES_COLORS.length] }} /> : null}
              <span className="trunc">{metricText(locale, key, names).label}</span>
              <button type="button" className="icon-btn" aria-label={t('common.remove')} onClick={() => onChange(chosen.filter((item) => item !== key))}>
                <Icon name="x" size={12} />
              </button>
            </span>
          ))}
        </div>
      ) : null}
      {multiple && units.size > 1 ? <span className="hint warn-text">{t('dashboards.editor.mixedUnits')}</span> : null}
      <input className="input input-sm" value={filter} onChange={(event) => setFilter(event.target.value)} placeholder={t('dashboards.editor.filterKeys')} aria-label={t('dashboards.editor.filterKeys')} />
      <div className="key-picker is-grouped" role="listbox" aria-multiselectable={multiple}>
        {loading ? (
          <div className="key-group">
            <InlineSkeleton lines={5} />
          </div>
        ) : null}
        {error ? <div className="xs error-text key-group">{hasKey(error) ? t(error as MessageKey) : error}</div> : null}
        {!loading && !error && !items.length ? <div className="xs faint key-group">{t('dashboards.editor.noKeys')}</div> : null}
        {!loading && items.length && !shown.length ? <div className="xs faint key-group">{t('dashboards.editor.noMatch')}</div> : null}
        {groups.map((group) => (
          <div key={`${group.family}:${group.name ?? ''}`} className="key-group" role="group" aria-label={group.items[0].groupLabel}>
            <div className="key-group-head">{group.items[0].groupLabel}</div>
            {group.items.map((item) => {
              const on = chosen.includes(item.key);
              const blocked = multiple && !on && chosen.length >= MAX_METRIC_KEYS;
              return (
                <label key={item.key} className={cn('check key-option is-rich', on && 'is-on', blocked && 'is-disabled')} title={item.key}>
                  <input
                    type={multiple ? 'checkbox' : 'radio'}
                    name={multiple ? undefined : 'stat-key'}
                    checked={on}
                    disabled={blocked}
                    onChange={() => onChange(multiple ? (on ? chosen.filter((key) => key !== item.key) : [...chosen, item.key]) : [item.key])}
                  />
                  <span className="key-text">
                    <span className="key-name">{item.short}</span>
                    {item.hint ? <span className="key-hint">{item.hint}</span> : null}
                  </span>
                </label>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

function ResourceSelect({ id, value, sources, help, helpLabel, onChange, allLabel }: { id: string; value: string | null; sources: DashboardSources; help: string; helpLabel: string; onChange: (id: string | null) => void; allLabel?: string }) {
  const t = useTranslator();
  return (
    <div className="field">
      <FieldLabel htmlFor={id} help={help} helpLabel={helpLabel}>
        {t('dashboards.editor.resource')}
      </FieldLabel>
      <SelectBox id={id} className="select" value={value ?? ''} onChange={(event) => onChange(event.target.value || null)}>
        {allLabel ? <option value="">{allLabel}</option> : null}
        {sources.resources.map((resource) => (
          <option key={resource.id} value={resource.id}>
            {resource.name} · {t(`kind.${resource.kind}` as MessageKey)}
          </option>
        ))}
      </SelectBox>
    </div>
  );
}

export function WidgetFrame({
  widget,
  project,
  range,
  sources,
  names,
  width,
  height,
  note,
  noteLabel,
}: {
  widget: Widget;
  project: WidgetProject;
  range: BoardPeriod;
  sources: DashboardSources;
  names: MetricNames;
  width?: number;
  height?: number;
  note?: string;
  noteLabel?: string;
}) {
  const titleOf = useWidgetTitle();
  return (
    <section
      className={cn('panel dash-widget preview-frame', `kind-${widget.kind}`)}
      style={{ ...(width ? { width: `min(100%, ${width}px)` } : {}), ...(height ? { height } : {}) }}
      onClickCapture={(event) => {
        if ((event.target as HTMLElement).closest('a')) event.preventDefault();
      }}
    >
      <header className="dash-widget-head">
        <span className="widget-kind">
          <Icon name={KIND_ICON[widget.kind]} size={14} />
        </span>
        <h3 className="trunc grow">{titleOf(widget, sources)}</h3>
        {note ? <HelpTip label={noteLabel ?? note}>{note}</HelpTip> : null}
      </header>
      <div className="dash-widget-body">
        <WidgetContent widget={widget} project={project} range={range} names={names} />
      </div>
    </section>
  );
}

export function widgetPixels(widget: { w: number; h: number }): { width: number; height: number } {
  return { width: Math.max(280, Math.round((widget.w / 12) * BOARD_PX - GAP_PX)), height: widget.h * ROW_PX + (widget.h - 1) * GAP_PX };
}

function WidgetPreview({ widget, size, message, project, range, sources, names }: { widget: Widget | null; size: { w: number; h: number }; message: string; project: WidgetProject; range: BoardPeriod; sources: DashboardSources; names: MetricNames }) {
  const t = useTranslator();
  const periodLabel = usePeriodLabel();
  const pixels = widgetPixels(size);
  return (
    <aside className="widget-editor-preview" aria-label={t('dashboards.preview.title')}>
      <div className="preview-head">
        <b>{t('dashboards.preview.title')}</b>
        <span className="row" style={{ gap: 8 }}>
          <span>{t('dashboards.preview.size', { w: size.w, h: size.h })}</span>
          <span className="preview-footprint" aria-hidden="true">
            {Array.from({ length: 12 }, (_, index) => (
              <i key={index} className={cn(index < size.w && 'is-on')} />
            ))}
          </span>
        </span>
      </div>
      <div className="preview-stage">
        {widget ? (
          <WidgetFrame widget={widget} project={project} range={range} sources={sources} names={names} width={pixels.width} height={pixels.height} />
        ) : (
          <section className="panel dash-widget preview-frame" style={{ width: `min(100%, ${pixels.width}px)`, height: pixels.height }}>
            <div className="preview-empty">
              <Icon name="eye" size={18} />
              <span>{message}</span>
            </div>
          </section>
        )}
      </div>
      <span className="xs faint">{t('dashboards.preview.range', { range: periodLabel(range) })}</span>
    </aside>
  );
}

export function WidgetEditor({
  project,
  range,
  initial,
  nextId,
  sources,
  onApply,
  onClose,
}: {
  project: WidgetProject;
  range: BoardPeriod;
  initial: Widget | null;
  nextId: string;
  sources: DashboardSources;
  onApply: (widget: Widget) => void;
  onClose: () => void;
}) {
  const t = useTranslator();
  const names = useMemo(() => sourceNames(sources), [sources]);
  const [draft, setDraft] = useState<Widget | null>(initial);
  const [applied, setApplied] = useState<QueryDefinition | null>(initial?.kind === 'query' && initial.query ? definitionOf(initial) : null);
  const [error, setError] = useState<string | null>(null);
  const update = (patch: Partial<Widget>) => setDraft((current) => (current ? ({ ...current, ...patch } as Widget) : current));
  const parsed = useMemo(() => (draft ? widgetSchema.safeParse(draft) : null), [draft]);
  const help = (key: string) => t(`dashboards.help.${key}` as MessageKey);
  const helpLabel = t('dashboards.help.aria');

  const apply = () => {
    if (!parsed) return;
    if (!parsed.success) {
      const message = parsed.error.issues[0]?.message ?? '';
      setError(hasKey(message) ? message : 'dashboards.error.invalid');
      return;
    }
    onApply(parsed.data);
  };

  const issue = parsed && !parsed.success ? (parsed.error.issues[0]?.message ?? '') : '';
  const footer = draft ? (
    <div className="row">
      {error ? <span className="error-text grow">{t(error as MessageKey)}</span> : <span className="grow" />}
      <button type="button" className="btn" onClick={initial ? onClose : () => setDraft(null)}>
        {initial ? t('common.cancel') : t('dashboards.editor.back')}
      </button>
      <button type="button" className="btn btn-primary" onClick={apply}>
        <Icon name="check" size={16} />
        {initial ? t('dashboards.editor.apply') : t('dashboards.editor.add')}
      </button>
    </div>
  ) : null;

  return (
    <Modal open onClose={onClose} title={initial ? t('dashboards.editor.editTitle') : draft ? t(`dashboards.kind.${draft.kind}` as MessageKey) : t('dashboards.editor.addTitle')} size={draft ? 'xl' : 'lg'} footer={footer}>
      {!draft ? (
        <div className="kind-grid">
          {WIDGET_KINDS.map((kind) => {
            const blocked = unavailable(kind, sources);
            return (
              <button
                key={kind}
                type="button"
                className="kind-card"
                disabled={Boolean(blocked)}
                onClick={() => {
                  setDraft(blank(kind, nextId, sources));
                  setApplied(null);
                }}
              >
                <KindSketch kind={kind} />
                <span className="row" style={{ gap: 8 }}>
                  <Icon name={KIND_ICON[kind]} size={16} />
                  <b>{t(`dashboards.kind.${kind}` as MessageKey)}</b>
                </span>
                <span className="xs faint">{blocked ? t(blocked) : t(`dashboards.kindHint.${kind}` as MessageKey)}</span>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="widget-editor">
          <div className="widget-editor-form stack">
            <div className="field">
              <FieldLabel htmlFor="widget-title" help={help('title')} helpLabel={helpLabel}>
                {t('dashboards.editor.title')}
              </FieldLabel>
              <input id="widget-title" className="input" value={draft.title} maxLength={80} onChange={(event) => update({ title: event.target.value })} placeholder={t('dashboards.editor.titlePlaceholder')} />
            </div>

            {draft.kind === 'metric' ? (
              <>
                <ResourceSelect id="widget-resource" value={draft.resourceId} sources={sources} help={help('resource')} helpLabel={helpLabel} onChange={(id) => update({ resourceId: id ?? '', keys: [] } as Partial<Widget>)} />
                <KeyPicker projectId={project.id} resourceId={draft.resourceId} chosen={draft.keys} multiple names={names} help={help('keys')} helpLabel={helpLabel} onChange={(keys) => update({ keys } as Partial<Widget>)} />
              </>
            ) : null}

            {draft.kind === 'stat' ? (
              <>
                <ResourceSelect id="widget-resource" value={draft.resourceId} sources={sources} help={help('resource')} helpLabel={helpLabel} onChange={(id) => update({ resourceId: id ?? '', key: '' } as Partial<Widget>)} />
                <KeyPicker
                  projectId={project.id}
                  resourceId={draft.resourceId}
                  chosen={draft.key ? [draft.key] : []}
                  multiple={false}
                  names={names}
                  help={help('key')}
                  helpLabel={helpLabel}
                  onChange={(keys) => update({ key: keys[0] ?? '' } as Partial<Widget>)}
                />
                <div className="form-grid">
                  <div className="field">
                    <FieldLabel htmlFor="widget-aggregate" help={help('aggregate')} helpLabel={helpLabel}>
                      {t('dashboards.editor.aggregate')}
                    </FieldLabel>
                    <SelectBox id="widget-aggregate" className="select" value={draft.aggregate} onChange={(event) => update({ aggregate: event.target.value } as Partial<Widget>)}>
                      {STAT_AGGREGATES.map((item) => (
                        <option key={item} value={item}>
                          {t(`dashboards.aggregate.${item}` as MessageKey)}
                        </option>
                      ))}
                    </SelectBox>
                  </div>
                  <div className="field">
                    <FieldLabel htmlFor="widget-direction" help={help('direction')} helpLabel={helpLabel}>
                      {t('dashboards.editor.direction')}
                    </FieldLabel>
                    <SelectBox id="widget-direction" className="select" value={draft.direction} onChange={(event) => update({ direction: event.target.value } as Partial<Widget>)}>
                      <option value="above">{t('dashboards.editor.direction.above')}</option>
                      <option value="below">{t('dashboards.editor.direction.below')}</option>
                    </SelectBox>
                  </div>
                  <div className="field">
                    <FieldLabel htmlFor="widget-warn" help={help('warn')} helpLabel={helpLabel}>
                      {t('dashboards.editor.warn')}
                    </FieldLabel>
                    <input id="widget-warn" className="input" inputMode="decimal" defaultValue={draft.warn ?? ''} onChange={(event) => update({ warn: numberOrNull(event.target.value) } as Partial<Widget>)} />
                  </div>
                  <div className="field">
                    <FieldLabel htmlFor="widget-crit" help={help('crit')} helpLabel={helpLabel}>
                      {t('dashboards.editor.crit')}
                    </FieldLabel>
                    <input id="widget-crit" className="input" inputMode="decimal" defaultValue={draft.crit ?? ''} onChange={(event) => update({ crit: numberOrNull(event.target.value) } as Partial<Widget>)} />
                  </div>
                </div>
                <span className="hint">{t('dashboards.editor.thresholdHint')}</span>
              </>
            ) : null}

            {draft.kind === 'findings' ? (
              <>
                <ResourceSelect
                  id="widget-resource"
                  value={draft.resourceId}
                  sources={sources}
                  allLabel={t('dashboards.editor.allResources')}
                  help={help('findingsResource')}
                  helpLabel={helpLabel}
                  onChange={(id) => update({ resourceId: id } as Partial<Widget>)}
                />
                <div className="form-grid">
                  <div className="field">
                    <FieldLabel htmlFor="widget-severity" help={help('severity')} helpLabel={helpLabel}>
                      {t('dashboards.editor.severity')}
                    </FieldLabel>
                    <SelectBox id="widget-severity" className="select" value={draft.severity} onChange={(event) => update({ severity: event.target.value } as Partial<Widget>)}>
                      <option value="all">{t('dashboards.editor.severity.all')}</option>
                      <option value="CRIT">{t('severity.CRIT')}</option>
                      <option value="WARN">{t('severity.WARN')}</option>
                    </SelectBox>
                  </div>
                  <div className="field">
                    <FieldLabel htmlFor="widget-limit" help={help('limit')} helpLabel={helpLabel}>
                      {t('dashboards.editor.limit')}
                    </FieldLabel>
                    <input id="widget-limit" className="input" type="number" min={3} max={20} value={draft.limit} onChange={(event) => update({ limit: Number(event.target.value) } as Partial<Widget>)} />
                  </div>
                </div>
              </>
            ) : null}

            {draft.kind === 'incidents' ? (
              <div className="form-grid">
                <div className="field">
                  <FieldLabel htmlFor="widget-scope" help={help('scope')} helpLabel={helpLabel}>
                    {t('dashboards.editor.scope')}
                  </FieldLabel>
                  <SelectBox id="widget-scope" className="select" value={draft.scope} onChange={(event) => update({ scope: event.target.value } as Partial<Widget>)}>
                    <option value="active">{t('dashboards.editor.scope.active')}</option>
                    <option value="recent">{t('dashboards.editor.scope.recent')}</option>
                  </SelectBox>
                </div>
                <div className="field">
                  <FieldLabel htmlFor="widget-limit" help={help('limit')} helpLabel={helpLabel}>
                    {t('dashboards.editor.limit')}
                  </FieldLabel>
                  <input id="widget-limit" className="input" type="number" min={3} max={20} value={draft.limit} onChange={(event) => update({ limit: Number(event.target.value) } as Partial<Widget>)} />
                </div>
              </div>
            ) : null}

            {draft.kind === 'slo' ? (
              <div className="field">
                <FieldLabel htmlFor="widget-slo" help={help('slo')} helpLabel={helpLabel}>
                  {t('dashboards.kind.slo')}
                </FieldLabel>
                <SelectBox id="widget-slo" className="select" value={draft.sloId} onChange={(event) => update({ sloId: event.target.value } as Partial<Widget>)}>
                  {sources.slos.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </SelectBox>
              </div>
            ) : null}

            {draft.kind === 'check' ? (
              <div className="field">
                <FieldLabel htmlFor="widget-check" help={help('check')} helpLabel={helpLabel}>
                  {t('dashboards.kind.check')}
                </FieldLabel>
                <SelectBox id="widget-check" className="select" value={draft.checkId} onChange={(event) => update({ checkId: event.target.value } as Partial<Widget>)}>
                  {sources.checks.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </SelectBox>
              </div>
            ) : null}

            {draft.kind === 'budget' ? (
              <div className="field">
                <FieldLabel htmlFor="widget-budget" help={help('budget')} helpLabel={helpLabel}>
                  {t('dashboards.kind.budget')}
                </FieldLabel>
                <SelectBox id="widget-budget" className="select" value={draft.budgetId} onChange={(event) => update({ budgetId: event.target.value } as Partial<Widget>)}>
                  {sources.budgets.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </SelectBox>
              </div>
            ) : null}

            {draft.kind === 'resources' ? (
              <div className="field">
                <FieldLabel help={help('resources')} helpLabel={helpLabel}>
                  {t('dashboards.editor.resources')}
                </FieldLabel>
                <span className="hint">{t('dashboards.editor.resourcesHint')}</span>
                <div className="key-picker">
                  {sources.resources.map((resource) => {
                    const on = draft.resourceIds.includes(resource.id);
                    return (
                      <label key={resource.id} className={cn('check key-option', on && 'is-on')}>
                        <input type="checkbox" checked={on} onChange={() => update({ resourceIds: on ? draft.resourceIds.filter((id) => id !== resource.id) : [...draft.resourceIds, resource.id] } as Partial<Widget>)} />
                        <span className="grow trunc">{resource.name}</span>
                        <span className="xs faint">{t(`kind.${resource.kind}` as MessageKey)}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {draft.kind === 'query' ? (
              <QueryFields project={project} range={range} draft={draft} sources={sources} applied={applied} help={help} helpLabel={helpLabel} update={update} onRun={setApplied} />
            ) : null}

            {draft.kind === 'text' ? (
              <div className="field">
                <FieldLabel htmlFor="widget-text" help={help('markdown')} helpLabel={helpLabel}>
                  {t('dashboards.editor.markdown')}
                </FieldLabel>
                <textarea id="widget-text" className="textarea" rows={8} maxLength={4000} value={draft.markdown} onChange={(event) => update({ markdown: event.target.value } as Partial<Widget>)} placeholder={t('dashboards.editor.markdownPlaceholder')} />
              </div>
            ) : null}

            <div className="form-grid">
              <div className="field">
                <FieldLabel help={help('width')} helpLabel={helpLabel}>
                  {t('dashboards.editor.width')}
                </FieldLabel>
                <Segmented<string> value={String(draft.w)} options={WIDGET_WIDTHS.map((width) => ({ value: String(width), label: t(`dashboards.width.${width}` as MessageKey) }))} onChange={(value) => update({ w: Number(value) as WidgetWidth })} />
              </div>
              <div className="field">
                <FieldLabel help={help('height')} helpLabel={helpLabel}>
                  {t('dashboards.editor.height')}
                </FieldLabel>
                <Segmented<string> value={String(draft.h)} options={WIDGET_HEIGHTS.map((height) => ({ value: String(height), label: t(`dashboards.height.${height}` as MessageKey) }))} onChange={(value) => update({ h: Number(value) as WidgetHeight })} />
              </div>
            </div>
          </div>
          <WidgetPreview
            widget={parsed?.success ? (parsed.data.kind === 'query' ? (applied ? { ...parsed.data, ...applied } : null) : parsed.data) : null}
            size={{ w: draft.w, h: draft.h }}
            message={hasKey(issue) ? t(issue as MessageKey) : draft.kind === 'query' && parsed?.success ? t('dashboards.query.runToPreview') : t('dashboards.preview.incomplete')}
            project={project}
            range={range}
            sources={sources}
            names={names}
          />
        </div>
      )}
    </Modal>
  );
}
