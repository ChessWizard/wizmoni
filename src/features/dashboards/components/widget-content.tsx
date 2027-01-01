'use client';

import type { BoardPeriod, Widget, WidgetOf } from '@/core/dashboards/model';
import { useTranslator } from '@/shared/i18n/provider';
import { Markdown } from '@/shared/ui/markdown';
import { BudgetWidget, CertificatesWidget, CostsWidget, SecurityWidget } from './account-widgets';
import { DeploysWidget, IncidentsWidget, OnCallWidget, PipelinesWidget } from './event-widgets';
import type { MetricNames } from './labels';
import { GaugeWidget, HeatmapWidget, MetricWidget, RankingWidget, StatWidget } from './measure-widgets';
import { QueryWidget } from './query-widget';
import { CheckWidget, FindingsWidget, ResourcesWidget, SloWidget, StatesWidget } from './state-widgets';
import type { WidgetProject } from './widget-parts';
import { Quiet } from './widget-parts';

function TextWidget({ widget }: { widget: WidgetOf<'text'> }) {
  const t = useTranslator();
  if (!widget.markdown.trim()) return <Quiet>{t('dashboards.widget.text.empty')}</Quiet>;
  return (
    <div className="widget-text">
      <Markdown text={widget.markdown} />
    </div>
  );
}

export function WidgetContent({ widget, project, range, names }: { widget: Widget; project: WidgetProject; range: BoardPeriod; names?: MetricNames }) {
  switch (widget.kind) {
    case 'metric':
      return <MetricWidget widget={widget} range={range} names={names} />;
    case 'stat':
      return <StatWidget widget={widget} range={range} names={names} />;
    case 'gauge':
      return <GaugeWidget widget={widget} range={range} names={names} />;
    case 'ranking':
      return <RankingWidget widget={widget} project={project} range={range} />;
    case 'heatmap':
      return <HeatmapWidget widget={widget} range={range} names={names} />;
    case 'findings':
      return <FindingsWidget widget={widget} project={project} range={range} />;
    case 'incidents':
      return <IncidentsWidget widget={widget} project={project} range={range} />;
    case 'slo':
      return <SloWidget widget={widget} project={project} range={range} />;
    case 'check':
      return <CheckWidget widget={widget} project={project} range={range} />;
    case 'resources':
      return <ResourcesWidget widget={widget} project={project} range={range} />;
    case 'states':
      return <StatesWidget widget={widget} project={project} range={range} />;
    case 'oncall':
      return <OnCallWidget widget={widget} project={project} range={range} />;
    case 'deploys':
      return <DeploysWidget widget={widget} project={project} range={range} />;
    case 'pipelines':
      return <PipelinesWidget widget={widget} project={project} range={range} />;
    case 'security':
      return <SecurityWidget widget={widget} project={project} range={range} />;
    case 'certificates':
      return <CertificatesWidget widget={widget} project={project} range={range} />;
    case 'costs':
      return <CostsWidget widget={widget} project={project} range={range} />;
    case 'budget':
      return <BudgetWidget widget={widget} project={project} range={range} />;
    case 'text':
      return <TextWidget widget={widget} />;
    case 'query':
      return <QueryWidget widget={widget} project={project} range={range} />;
  }
}
