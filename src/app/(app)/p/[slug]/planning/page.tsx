import { permits } from '@/core/auth/claims';
import { redirect } from 'next/navigation';
import { requireUser } from '@/services/auth/guard';
import { serverTranslator } from '@/services/panel/translator';
import { activeRun } from '@/services/planning/chaos';
import { dependencyReport } from '@/services/planning/dependencies';
import { forecastReport, planningSettings } from '@/services/planning/forecast';
import { entryProfiles } from '@/services/planning/volume';
import { systemModel } from '@/services/system/model';
import type { IconName } from '@/shared/ui/icons';
import { PageHead } from '@/shared/ui/primitives';
import { CapacityView } from '@/features/insights/components/capacity-view';
import { ActiveRunBanner } from '@/features/planning/components/chaos-view';
import { DependenciesView } from '@/features/planning/components/dependencies-view';
import { ForecastView } from '@/features/planning/components/forecast-view';
import { loadProjectArea } from '@/features/projects/load';
import { TabNav } from '@/shared/ui/tab-nav';

const TABS = ['forecast', 'whatif', 'dependencies'] as const;
const MOVED = ['loadtests', 'chaos'];
type Tab = (typeof TABS)[number];
const TAB_ICON: Record<Tab, IconName> = { forecast: 'activity', whatif: 'layers', dependencies: 'topology' };

export default async function PlanningPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ tab?: string; target?: string }> }) {
  const { slug } = await params;
  const query = await searchParams;
  const [, project, t] = await Promise.all([requireUser(), loadProjectArea(slug, 'planning'), serverTranslator()]);
  if (query.tab && MOVED.includes(query.tab)) redirect(`/p/${project.slug}/tests?tab=${query.tab}${query.target ? `&target=${encodeURIComponent(query.target)}` : ''}`);
  const tab: Tab = (TABS as readonly string[]).includes(query.tab ?? '') ? (query.tab as Tab) : 'forecast';
  const base = `/p/${project.slug}/planning`;
  const ref = { id: project.id, slug: project.slug };
  const canOperate = permits(project.access, 'planning', 'operate');
  const canConfigure = permits(project.access, 'planning', 'configure');
  const active = await activeRun(project.id);

  let body: React.ReactNode = null;
  if (tab === 'forecast') {
    body = <ForecastView project={ref} report={await forecastReport(project.id)} canConfigure={canConfigure} />;
  } else if (tab === 'whatif') {
    const model = await systemModel(project.id);
    const profiles = await entryProfiles(model, model.at);
    body = <CapacityView project={ref} model={model} canOperate={canOperate} profiles={profiles} now={model.at} />;
  } else {
    const [report, settings] = await Promise.all([dependencyReport(project.id), planningSettings(project.id)]);
    body = <DependenciesView project={ref} rows={report.rows} coverage={report.coverage} canConfigure={canConfigure} chaosEnabled={settings.chaosEnabled} />;
  }

  return (
    <div className="page">
      <PageHead eyebrow={t('nav.section.operate')} title={t('planning.title')} lede={t('planning.lede')} />
      {active ? <ActiveRunBanner project={ref} run={active} canOperate={canOperate} /> : null}
      <TabNav label={t('planning.title')} skeleton="chart" items={TABS.map((item) => ({ href: item === 'forecast' ? base : `${base}?tab=${item}`, label: t(`planning.tab.${item}`), icon: TAB_ICON[item], on: tab === item }))} />
      {body}
    </div>
  );
}
