import { permits } from '@/core/auth/claims';
import { codeHostOf } from '@/core/delivery/model';
import { requireUser } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';
import type { RunFilter } from '@/services/delivery/pipelines';
import { RUN_FILTERS, deliveryStats, deliveryTargets, runsPage, waitingRuns } from '@/services/delivery/pipelines';
import type { PullFilter } from '@/services/delivery/pulls';
import { PULL_FILTERS, listPulls } from '@/services/delivery/pulls';
import { regressionWatch } from '@/services/delivery/regression';
import { listConnections, listRepositories } from '@/services/delivery/repos';
import { serverTranslator } from '@/services/panel/translator';
import { AutoRefresh } from '@/shared/ui/auto-refresh';
import type { IconName } from '@/shared/ui/icons';
import { PageHead } from '@/shared/ui/primitives';
import { PipelinesView } from '@/features/delivery/components/pipelines-view';
import { PullsView } from '@/features/delivery/components/pulls-view';
import { SchedulesPanel } from '@/features/deployflow/components/flow-schedules';
import { FlowsView } from '@/features/deployflow/components/flows-view';
import { planCatalog } from '@/services/deployflow/facts';
import { flowDetail, listFlows, listRuns } from '@/services/deployflow/flows';
import { listSchedules } from '@/services/deployflow/schedules';
import { parsePositions } from '@/core/topology/layout';
import { flowDiagnoses } from '@/services/deployflow/diagnosis';
import { runView } from '@/services/deployflow/view';
import { RepositoriesView } from '@/features/delivery/components/repositories-view';
import { loadProjectArea } from '@/features/projects/load';
import { TabNav } from '@/shared/ui/tab-nav';

const TABS = ['pipelines', 'flows', 'pulls', 'repositories'] as const;
type Tab = (typeof TABS)[number];
const TAB_ICON: Record<Tab, IconName> = { pipelines: 'rocket', flows: 'flows', pulls: 'split', repositories: 'code' };

export default async function DeliveryPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ tab?: string; filter?: string; repo?: string; resource?: string; run?: string; deploy?: string; state?: string; page?: string; flow?: string; edit?: string }> }) {
  const { slug } = await params;
  const query = await searchParams;
  const [, project, t] = await Promise.all([requireUser(), loadProjectArea(slug, 'delivery'), serverTranslator()]);
  const tab: Tab = (TABS as readonly string[]).includes(query.tab ?? '') ? (query.tab as Tab) : 'pipelines';
  const base = `/p/${project.slug}/delivery`;
  const canOperate = permits(project.access, 'delivery', 'operate');
  const canConfigure = permits(project.access, 'delivery', 'configure');
  const ref = { id: project.id, slug: project.slug };

  let body: React.ReactNode = null;
  let active = false;
  if (tab === 'pipelines') {
    const filter: RunFilter = (RUN_FILTERS as readonly string[]).includes(query.filter ?? '') ? (query.filter as RunFilter) : 'all';
    const repositoryId = query.repo || null;
    const resourceId = query.resource || null;
    const [stats, first, waiting, targets, repositories, watch] = await Promise.all([
      deliveryStats(project.id),
      runsPage(project.id, { filter, repositoryId, resourceId }),
      waitingRuns(project.id),
      deliveryTargets(project.id),
      prisma.codeRepository.findMany({ where: { projectId: project.id }, select: { id: true, owner: true, name: true, provider: true }, orderBy: [{ owner: 'asc' }, { name: 'asc' }] }),
      regressionWatch(project.id),
    ]);
    active = stats.active > 0 || watch.pending.length > 0;
    body = (
      <PipelinesView
        project={ref}
        stats={stats}
        first={first}
        waiting={waiting}
        targets={targets}
        repositories={repositories.map((repository) => ({ id: repository.id, fullName: `${repository.owner}/${repository.name}`, provider: codeHostOf(repository.provider) }))}
        filter={filter}
        repositoryId={repositoryId}
        resourceId={resourceId}
        openRun={query.run || null}
        watch={watch}
        openDeploy={query.deploy || null}
        canOperate={canOperate}
        canConfigure={canConfigure}
      />
    );
  } else if (tab === 'flows') {
    const [flows, runs, catalog, schedules] = await Promise.all([listFlows(project.id), listRuns(project.id, { take: 30 }), planCatalog(project.id), listSchedules(project.id)]);
    const stored = await prisma.project.findUnique({ where: { id: project.id }, select: { topologyLayout: true } });
    const flowCatalog = {
      links: catalog.links,
      scenarios: catalog.scenarios.map((scenario) => ({ id: scenario.id, name: scenario.name, resourceId: scenario.resourceId })),
      resources: catalog.resources,
      uses: catalog.uses,
      layout: parsePositions(stored?.topologyLayout, new Set(catalog.resources.map((resource) => resource.id))),
    };
    const flow = query.flow ? await flowDetail(project.id, query.flow) : null;
    const run = query.run && query.edit === undefined ? await runView(project.id, query.run) : null;
    const diagnoses = run?.status === 'failure' ? await flowDiagnoses(project.id, run.id) : [];
    const editing = query.edit === 'new' && canConfigure ? 'new' : query.edit && flow && canConfigure ? 'edit' : null;
    active = runs.some((item) => item.status === 'running');
    body = (
      <FlowsView
        project={ref}
        flows={flows}
        runs={runs}
        catalog={flowCatalog}
        flow={flow}
        run={run}
        editing={editing}
        canOperate={canOperate}
        canConfigure={canConfigure}
        diagnoses={diagnoses}
        schedules={<SchedulesPanel key="schedules" project={ref} schedules={schedules} flows={flows} catalog={flowCatalog} canConfigure={canConfigure} />}
      />
    );
  } else if (tab === 'pulls') {
    const repositories = await prisma.codeRepository.findMany({ where: { projectId: project.id, provider: 'github' }, select: { id: true, owner: true, name: true }, orderBy: [{ owner: 'asc' }, { name: 'asc' }] });
    const repositoryId = query.repo && repositories.some((repository) => repository.id === query.repo) ? query.repo : null;
    const state: PullFilter = (PULL_FILTERS as readonly string[]).includes(query.state ?? '') ? (query.state as PullFilter) : 'open';
    const page = Math.max(1, Math.min(50, Number(query.page) || 1));
    const pulls = repositories.length ? await listPulls(project.id, { repositoryId, filter: state, page }) : { items: [], errors: [], more: false };
    body = (
      <PullsView
        project={ref}
        items={pulls.items}
        errors={pulls.errors}
        state={state}
        page={page}
        more={pulls.more}
        repositories={repositories.map((repository) => ({ id: repository.id, fullName: `${repository.owner}/${repository.name}` }))}
        repositoryId={repositoryId}
        canConfigure={canConfigure}
      />
    );
  } else {
    const [connections, repositories, resources] = await Promise.all([
      listConnections(project.id),
      listRepositories(project.id),
      prisma.resource.findMany({ where: { projectId: project.id }, select: { id: true, name: true, kind: true }, orderBy: { name: 'asc' } }),
    ]);
    body = <RepositoriesView project={ref} connections={connections} repositories={repositories} resources={resources} canOperate={canOperate} canConfigure={canConfigure} />;
  }

  return (
    <div className="page">
      <AutoRefresh when={active} everyMs={15000} />
      <PageHead eyebrow={t('nav.section.operate')} title={t('delivery.title')} lede={t('delivery.lede')} />
      <TabNav label={t('delivery.title')} skeleton="tiles" items={TABS.map((item) => ({ href: item === 'pipelines' ? base : `${base}?tab=${item}`, label: t(`delivery.tab.${item}`), icon: TAB_ICON[item], on: tab === item }))} />
      {body}
    </div>
  );
}
