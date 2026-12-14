import { can } from '@/core/auth/roles';
import { requireUser } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';
import { serverTranslator } from '@/services/panel/translator';
import { publicUrl } from '@/services/paths';
import { activeRun, experimentRows, runRows } from '@/services/planning/chaos';
import { dependencyReport } from '@/services/planning/dependencies';
import { forecastReport, planningSettings } from '@/services/planning/forecast';
import { loadTestRows } from '@/services/planning/loadtests';
import { entryProfiles } from '@/services/planning/volume';
import { systemModel } from '@/services/system/model';
import type { IconName } from '@/shared/ui/icons';
import { PageHead } from '@/shared/ui/primitives';
import { CapacityView } from '@/features/insights/components/capacity-view';
import { ActiveRunBanner, ChaosView } from '@/features/planning/components/chaos-view';
import { DependenciesView } from '@/features/planning/components/dependencies-view';
import { ForecastView } from '@/features/planning/components/forecast-view';
import { LoadTestsView } from '@/features/planning/components/loadtests-view';
import { loadProject } from '@/features/projects/load';
import { TabNav } from '@/shared/ui/tab-nav';

const TABS = ['forecast', 'whatif', 'loadtests', 'chaos', 'dependencies'] as const;
type Tab = (typeof TABS)[number];
const TAB_ICON: Record<Tab, IconName> = { forecast: 'activity', whatif: 'layers', loadtests: 'gauge', chaos: 'flask', dependencies: 'topology' };

export default async function PlanningPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ tab?: string; target?: string }> }) {
  const { slug } = await params;
  const query = await searchParams;
  const [, project, t] = await Promise.all([requireUser(), loadProject(slug), serverTranslator()]);
  const tab: Tab = (TABS as readonly string[]).includes(query.tab ?? '') ? (query.tab as Tab) : 'forecast';
  const base = `/p/${project.slug}/planning`;
  const ref = { id: project.id, slug: project.slug };
  const canOperate = can(project.role, 'operate');
  const canConfigure = can(project.role, 'configure');
  const active = await activeRun(project.id);

  let body: React.ReactNode = null;
  if (tab === 'forecast') {
    body = <ForecastView project={ref} report={await forecastReport(project.id)} canConfigure={canConfigure} />;
  } else if (tab === 'whatif') {
    const model = await systemModel(project.id);
    const profiles = await entryProfiles(model, model.at);
    body = <CapacityView project={ref} model={model} canOperate={canOperate} profiles={profiles} now={model.at} />;
  } else if (tab === 'loadtests') {
    const [rows, resources] = await Promise.all([
      loadTestRows(project.id),
      prisma.resource.findMany({ where: { projectId: project.id, kind: { in: ['api', 'worker'] } }, select: { id: true, name: true, kind: true }, orderBy: { name: 'asc' } }),
    ]);
    body = <LoadTestsView project={ref} rows={rows} resources={resources} endpoint={publicUrl('/api/ingest/loadtests') ?? null} canOperate={canOperate} />;
  } else if (tab === 'chaos') {
    const [settings, experiments, runs, model] = await Promise.all([planningSettings(project.id), experimentRows(project.id), runRows(project.id), systemModel(project.id)]);
    const resources = model.nodes
      .filter((node) => node.enabled)
      .map((node) => ({ id: node.id, name: node.name, kind: node.kind, platform: node.platform }))
      .sort((a, b) => a.name.localeCompare(b.name));
    const presetTarget = query.target && resources.some((resource) => resource.id === query.target) ? query.target : null;
    body = <ChaosView project={ref} settings={settings} experiments={experiments} runs={runs} active={active} resources={resources} presetTarget={presetTarget} canOperate={canOperate} canConfigure={canConfigure} />;
  } else {
    const [report, settings] = await Promise.all([dependencyReport(project.id), planningSettings(project.id)]);
    body = <DependenciesView project={ref} rows={report.rows} coverage={report.coverage} canConfigure={canConfigure} chaosEnabled={settings.chaosEnabled} />;
  }

  return (
    <div className="page">
      <PageHead eyebrow={t('nav.planning')} title={t('planning.title')} lede={t('planning.lede')} />
      {active && tab !== 'chaos' ? <ActiveRunBanner project={ref} run={active} canOperate={canOperate} /> : null}
      <TabNav label={t('planning.title')} skeleton="chart" items={TABS.map((item) => ({ href: item === 'forecast' ? base : `${base}?tab=${item}`, label: t(`planning.tab.${item}`), icon: TAB_ICON[item], on: tab === item }))} />
      {body}
    </div>
  );
}
