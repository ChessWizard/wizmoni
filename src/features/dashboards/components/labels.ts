import { useCallback } from 'react';
import type { Widget } from '@/core/dashboards/model';
import { metricUnit } from '@/core/dashboards/model';
import type { MetricFamily } from '@/core/metrics/catalog';
import { describeMetric } from '@/core/metrics/catalog';
import type { Locale } from '@/shared/i18n/config';
import type { MessageKey } from '@/shared/i18n/translate';
import { translateDynamic } from '@/shared/i18n/translate';
import { useLocale, useTranslator } from '@/shared/i18n/provider';

export interface DashboardSources {
  resources: { id: string; name: string; kind: string }[];
  relations: { id: string; label: string }[];
  slos: { id: string; name: string }[];
  checks: { id: string; name: string }[];
  budgets: { id: string; name: string }[];
}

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

export function useWidgetTitle() {
  const t = useTranslator();
  const locale = useLocale();
  return useCallback(
    (widget: Widget, sources: DashboardSources): string => {
      if (widget.title) return widget.title;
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
        default:
          return t(`dashboards.kind.${widget.kind}` as MessageKey);
      }
    },
    [locale, t],
  );
}
