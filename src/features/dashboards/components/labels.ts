import { useCallback } from 'react';
import type { DashboardSources, Widget } from '@/core/dashboards/model';
import { widgetTitle } from '@/shared/i18n/dashboard-text';
import { useLocale } from '@/shared/i18n/provider';

export type { DashboardSources } from '@/core/dashboards/model';
export type { MetricNames, MetricText } from '@/shared/i18n/dashboard-text';
export { metricLabel, metricText, sourceNames } from '@/shared/i18n/dashboard-text';

export function useWidgetTitle() {
  const locale = useLocale();
  return useCallback((widget: Widget, sources: DashboardSources): string => widgetTitle(locale, widget, sources), [locale]);
}
