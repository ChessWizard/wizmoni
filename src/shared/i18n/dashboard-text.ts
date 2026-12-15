import type { DashboardSources, Widget } from '@/core/dashboards/model';
import { metricUnit } from '@/core/dashboards/model';
import type { MetricFamily } from '@/core/metrics/catalog';
import { describeMetric } from '@/core/metrics/catalog';
import type { Locale } from '@/shared/i18n/config';
import { hasKey, translateDynamic } from '@/shared/i18n/translate';

export type MetricNames = Record<string, string>;

export interface MetricText {
  key: string;
  label: string;
  short: string;
  hint: string;
  family: MetricFamily;
  group: string;
  groupLabel: string;
}

export function sourceNames(sources: Pick<DashboardSources, 'resources' | 'relations'>): MetricNames {
  return Object.fromEntries([...sources.resources.map((item) => [item.id, item.name]), ...sources.relations.map((item) => [item.id, item.label])]);
}

export function metricText(locale: Locale, key: string, names: MetricNames = {}): MetricText {
  const doc = describeMetric(key);
  const name = doc.name === null ? null : (names[doc.name] ?? doc.name);
  const short = doc.id ? translateDynamic(locale, `metricDoc.${doc.id}`, undefined, key) : translateDynamic(locale, `forecast.metric.${key}`, undefined, key);
  const hint = doc.id ? translateDynamic(locale, `metricHint.${doc.id}`) : translateDynamic(locale, `metricUnitHint.${metricUnit(key)}`);
  const groupLabel = translateDynamic(locale, `metricFamily.${doc.family}`, name === null ? undefined : { name }, name ?? doc.family);
  return { key, label: name === null ? short : `${short} · ${name}`, short, hint, family: doc.family, group: `${doc.family}:${doc.name ?? ''}`, groupLabel };
}

export function metricLabel(locale: Locale, key: string, names?: MetricNames): string {
  return metricText(locale, key, names).label;
}

export function widgetTitle(locale: Locale, widget: Widget, sources: DashboardSources): string {
  if (widget.title) return widget.title;
  const t = (key: string) => translateDynamic(locale, key, undefined, key);
  const names = sourceNames(sources);
  const resource = (id: string | null) => sources.resources.find((item) => item.id === id)?.name;
  switch (widget.kind) {
    case 'metric':
      return [resource(widget.resourceId), widget.keys.map((key) => metricLabel(locale, key, names)).join(', ')].filter(Boolean).join(' · ');
    case 'stat':
      return [resource(widget.resourceId), metricLabel(locale, widget.key, names)].filter(Boolean).join(' · ');
    case 'findings':
      return widget.resourceId ? `${t('dashboards.kind.findings')} · ${resource(widget.resourceId) ?? ''}` : t('dashboards.kind.findings');
    case 'slo':
      return sources.slos.find((item) => item.id === widget.sloId)?.name ?? t('dashboards.kind.slo');
    case 'check':
      return sources.checks.find((item) => item.id === widget.checkId)?.name ?? t('dashboards.kind.check');
    case 'budget':
      return sources.budgets.find((item) => item.id === widget.budgetId)?.name ?? t('dashboards.kind.budget');
    case 'query':
      return [resource(widget.resourceId), hasKey(`explorer.q.${widget.query}.title`) ? t(`explorer.q.${widget.query}.title`) : t('dashboards.kind.query')].filter(Boolean).join(' · ');
    default:
      return t(`dashboards.kind.${widget.kind}`);
  }
}
