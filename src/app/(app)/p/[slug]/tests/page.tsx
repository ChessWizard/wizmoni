import { permits } from '@/core/auth/claims';
import { requireUser } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';
import { serverTranslator } from '@/services/panel/translator';
import { publicUrl } from '@/services/paths';
import { activeRun, experimentRows, runRows as chaosRunRows } from '@/services/planning/chaos';
import { planningSettings } from '@/services/planning/forecast';
import { loadTestRows } from '@/services/planning/loadtests';
import { systemModel } from '@/services/system/model';
import { runRows, testsOverview } from '@/services/tests/runs';
import { scenarioRows } from '@/services/tests/scenarios';
import type { IconName } from '@/shared/ui/icons';
import { PageHead } from '@/shared/ui/primitives';
import { TabNav } from '@/shared/ui/tab-nav';
import { ActiveRunBanner, ChaosView } from '@/features/planning/components/chaos-view';
import { LoadTestsView } from '@/features/planning/components/loadtests-view';
import { loadProjectArea } from '@/features/projects/load';
import { RunsView } from '@/features/tests/components/run-view';
import { ScenariosView } from '@/features/tests/components/scenarios-view';
import { TestsOverviewView } from '@/features/tests/components/tests-overview';

const TABS = ['overview', 'scenarios', 'runs', 'loadtests', 'chaos'] as const;
type Tab = (typeof TABS)[number];
const TAB_ICON: Record<Tab, IconName> = { overview: 'overview', scenarios: 'flask', runs: 'logs', loadtests: 'gauge', chaos: 'zap' };

export default async function TestsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ tab?: string; target?: string }> }) {
  const { slug } = await params;
  const query = await searchParams;
  const [, project, t] = await Promise.all([requireUser(), loadProjectArea(slug, 'tests'), serverTranslator()]);
  const tab: Tab = (TABS as readonly string[]).includes(query.tab ?? '') ? (query.tab as Tab) : 'overview';
  const base = `/p/${project.slug}/tests`;
  const ref = { id: project.id, slug: project.slug };
  const canOperate = permits(project.access, 'tests', 'operate');
  const canConfigure = permits(project.access, 'tests', 'configure');
  const active = await activeRun(project.id);

  let body: React.ReactNode = null;
  if (tab === 'overview') {
    body = <TestsOverviewView project={ref} overview={await testsOverview(project.id)} />;
  } else if (tab === 'scenarios') {
    const [rows, resources] = await Promise.all([
      scenarioRows(project.id),
      prisma.resource.findMany({ where: { projectId: project.id, enabled: true }, select: { id: true, name: true, kind: true }, orderBy: { name: 'asc' } }),
    ]);
    body = <ScenariosView project={ref} rows={rows} resources={resources} canOperate={canOperate} />;
  } else if (tab === 'runs') {
    body = <RunsView project={ref} rows={await runRows(project.id, { limit: 200 })} />;
  } else if (tab === 'loadtests') {
    const [rows, resources] = await Promise.all([
      loadTestRows(project.id),
      prisma.resource.findMany({ where: { projectId: project.id, kind: { in: ['api', 'worker'] } }, select: { id: true, name: true, kind: true }, orderBy: { name: 'asc' } }),
    ]);
    body = <LoadTestsView project={ref} rows={rows} resources={resources} endpoint={publicUrl('/api/ingest/loadtests') ?? null} canOperate={canOperate} />;
  } else {
    const [settings, experiments, runs, model] = await Promise.all([planningSettings(project.id), experimentRows(project.id), chaosRunRows(project.id), systemModel(project.id)]);
    const resources = model.nodes
      .filter((node) => node.enabled)
      .map((node) => ({ id: node.id, name: node.name, kind: node.kind, platform: node.platform }))
      .sort((a, b) => a.name.localeCompare(b.name));
    const presetTarget = query.target && resources.some((resource) => resource.id === query.target) ? query.target : null;
    body = <ChaosView project={ref} settings={settings} experiments={experiments} runs={runs} active={active} resources={resources} presetTarget={presetTarget} canOperate={canOperate} canConfigure={canConfigure} />;
  }

  return (
    <div className="page">
      <PageHead eyebrow={t('nav.section.tests')} title={t('tests.title')} lede={t('tests.lede')} />
      {active && tab !== 'chaos' ? <ActiveRunBanner project={ref} run={active} canOperate={canOperate} /> : null}
      <TabNav label={t('tests.title')} skeleton="list" items={TABS.map((item) => ({ href: item === 'overview' ? base : `${base}?tab=${item}`, label: t(`tests.tab.${item}`), icon: TAB_ICON[item], on: tab === item }))} />
      {body}
    </div>
  );
}
