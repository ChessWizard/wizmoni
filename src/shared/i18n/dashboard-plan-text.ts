import type { DashboardSources, Widget, WidgetOf } from '@/core/dashboards/model';
import { formatMetric, metricUnit, widgetKeys } from '@/core/dashboards/model';
import type { PlannedChange } from '@/core/dashboards/plan-changes';
import type { ChangedSetting, SettingValue, WidgetSetting } from '@/core/dashboards/plan-settings';
import { readSettings } from '@/core/dashboards/plan-settings';
import { DASH, formatNumber } from '@/core/format/units';
import type { Locale } from '@/shared/i18n/config';
import { NUMBER_LOCALE } from '@/shared/i18n/config';
import { metricLabel, sourceNames, widgetTitle } from '@/shared/i18n/dashboard-text';
import { translateDynamic } from '@/shared/i18n/translate';

export interface ChangeLine {
  name: ChangedSetting | 'place';
  label: string;
  before: string;
  after: string;
  /** The whole new text of a note or an SQL query, too long for a line. */
  block?: string;
}

const NAMED = 4;
const DIGITS = 3;
const READABLE = 1e11;

function several(items: readonly string[], none: string = DASH): string {
  if (!items.length) return none;
  return items.length > NAMED ? `${items.slice(0, NAMED).join(', ')} +${items.length - NAMED}` : items.join(', ');
}

function columnText(widget: Widget, key: string): string {
  return (widget.kind === 'query' && widget.columns.find((column) => column.key === key)?.label) || key;
}

function filterTexts(widget: WidgetOf<'query'>, locale: Locale): string[] {
  const side = (value: number | null) => (value === null ? '' : formatNumber(value, NUMBER_LOCALE[locale], DIGITS));
  return widget.tools.filters.map((filter) => {
    const name = columnText(widget, filter.key);
    if (filter.values.length || filter.text) return `${name}: ${filter.values.join(', ') || filter.text}`;
    if (filter.min === null && filter.max === null) return name;
    return Math.max(Math.abs(filter.min ?? 0), Math.abs(filter.max ?? 0)) < READABLE ? `${name}: ${side(filter.min)} – ${side(filter.max)}` : `${name}: …`;
  });
}

function valueText(locale: Locale, widget: Widget, name: WidgetSetting, value: SettingValue, sources: DashboardSources): string {
  const t = (key: string, params?: Record<string, string | number>) => translateDynamic(locale, key, params, String(value));
  const items = Array.isArray(value) ? value : [];
  const number = (amount: number) => formatNumber(amount, NUMBER_LOCALE[locale], DIGITS);
  const nameOf = (id: string) => [...sources.resources, ...sources.slos, ...sources.checks, ...sources.budgets, ...sources.schedules].find((item) => item.id === id)?.name ?? id;
  if (typeof value === 'boolean') return t(value ? 'common.yes' : 'common.no');
  switch (name) {
    case 'title':
      return widgetTitle(locale, widget, sources);
    case 'w':
      return `${value}/12`;
    case 'resourceId':
      return value === null ? t('dashboards.editor.allResources') : nameOf(String(value));
    case 'resourceKind':
      return t(`kind.${value}`);
    case 'targetId':
      return nameOf(String(value));
    case 'resourceIds':
    case 'targetIds':
      return several(items.map(nameOf), t('dashboards.plan.value.all'));
    case 'keys':
      return several(items.map((key) => metricLabel(locale, key, sourceNames(sources))));
    case 'aggregate':
      return t(widget.kind === 'query' ? `dashboards.query.aggregate.${value}` : `dashboards.aggregate.${value}`);
    case 'direction':
      return t(`dashboards.editor.direction.${value}`);
    case 'style':
      return t(`dashboards.style.${value}`);
    case 'severity':
      return t(value === 'all' ? 'dashboards.editor.severity.all' : `severity.${value}`);
    case 'scope':
      return t(widget.kind === 'states' ? `dashboards.states.scope.${value}` : `dashboards.editor.scope.${value}`);
    case 'filter':
      return t(`delivery.filter.${value}`);
    case 'order':
      return t(`dashboards.order.${value}`);
    case 'days':
      return value === null ? t('dashboards.editor.everyExpiry') : t(widget.kind === 'certificates' ? 'dashboards.editor.withinDays' : 'dashboards.editor.lastDays', { count: Number(value) });
    case 'layout':
      return t(`dashboards.heat.layout.${value}`);
    case 'period':
      return t(`costs.range.${value}`);
    case 'groupBy':
      return t(`costs.group.${value}`);
    case 'costMetric':
      return t(`costs.metric.${value}`);
    case 'view':
      return t(`dashboards.query.view.${value}`);
    case 'unit':
      return t(`dashboards.query.unit.${value}`);
    case 'refresh':
      return t(`dashboards.query.refresh.${value}`);
    case 'combine':
      return value === null ? DASH : t(`dashboards.combine.mode.${value}`);
    case 'x':
    case 'split':
      return value === null ? DASH : columnText(widget, String(value));
    case 'y':
    case 'hide':
      return several(items.map((key) => columnText(widget, key)));
    case 'columns':
      return several(items.map((item) => item.replace('=', ': ')));
    case 'computed':
      return several(items.map((item) => item.replace('=', ' = ')));
    case 'filters':
      return widget.kind === 'query' ? several(filterTexts(widget, locale)) : DASH;
    case 'orderBy': {
      const order = widget.kind === 'query' ? widget.tools.order : null;
      return order ? `${columnText(widget, order.key)} · ${t(`dashboards.table.direction.${order.direction}`)}` : t('dashboards.table.orderNone');
    }
    case 'warn':
    case 'crit':
    case 'min':
    case 'max':
      if (typeof value !== 'number') return DASH;
      return widget.kind === 'query' ? number(value) : formatMetric(value, metricUnit(widgetKeys(widget)[0] ?? ''), NUMBER_LOCALE[locale]);
    default:
      return typeof value === 'number' ? number(value) : several([value].flat().flatMap((item) => (item === null || item === '' ? [] : [item])));
  }
}

const BLOCKS: readonly ChangedSetting[] = ['sql', 'markdown'];

/** What an update changes, one line per setting, in the words of the widget editor. */
export function changeLines(locale: Locale, { before, widget, place, settings }: Extract<PlannedChange, { action: 'update' }>, sources: DashboardSources): ChangeLine[] {
  const t = (key: string, params?: Record<string, string | number>) => translateDynamic(locale, key, params, key);
  const label = (name: ChangeLine['name']) => t(`dashboards.plan.set.${name}`);
  const old = new Map(readSettings(before));
  const next = new Map(readSettings(widget));
  const further = (item: Widget) => (item.kind === 'query' ? several(item.sources.map((source) => sources.resources.find((resource) => resource.id === source.resourceId)?.name ?? source.resourceId)) : DASH);
  const lines: ChangeLine[] = settings.map((name) => {
    const head = { name, label: label(name) };
    if (name === 'kind') return { ...head, before: t(`dashboards.kind.${before.kind}`), after: t(`dashboards.kind.${widget.kind}`) };
    if (name === 'sources') return { ...head, before: further(before), after: further(widget) };
    const line = { ...head, before: valueText(locale, before, name, old.get(name) ?? null, sources), after: valueText(locale, widget, name, next.get(name) ?? null, sources) };
    return BLOCKS.includes(name) ? { ...line, block: String(next.get(name) ?? '') } : line;
  });
  const spot = ({ row, col }: { row: number; col: number }) => t('dashboards.plan.place', { row: row + 1, col: col + 1 });
  return place ? [...lines, { name: 'place', label: label('place'), before: spot(before), after: spot(place) }] : lines;
}
