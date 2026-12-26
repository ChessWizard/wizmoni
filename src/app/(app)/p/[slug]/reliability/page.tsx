import type { Feature } from '@/core/auth/features';
import { openTabs, tabOf } from '@/core/auth/tabs';
import { notFound } from 'next/navigation';
import { requireUser } from '@/services/auth/guard';
import { checkRows } from '@/services/checks/manage';
import { prisma } from '@/services/db/client';
import { deploysPage } from '@/services/deploys/record';
import { incidentSettings } from '@/services/incidents/settings';
import { logMetricRows, logReadableResources } from '@/services/logmetrics/runner';
import { serverTranslator } from '@/services/panel/translator';
import { publicUrl } from '@/services/paths';
import { sloRows, sloSources } from '@/services/slo/manage';
import { traceServices } from '@/services/traces/read';
import { AutoRefresh } from '@/shared/ui/auto-refresh';
import type { IconName } from '@/shared/ui/icons';
import { PageHead } from '@/shared/ui/primitives';
import { ChecksView } from '@/features/reliability/components/checks-view';
import { DeploysView } from '@/features/reliability/components/deploys-view';
import { LogMetricsView } from '@/features/reliability/components/logmetrics-view';
import { SlosView } from '@/features/reliability/components/slos-view';
import { loadProjectArea } from '@/features/projects/load';
import { TabNav } from '@/shared/ui/tab-nav';

const TABS = ['slos', 'checks', 'logs', 'deploys'] as const;
type Tab = (typeof TABS)[number];
const TAB_ICON: Record<Tab, IconName> = { slos: 'target', checks: 'pulse', logs: 'logs', deploys: 'rocket' };
const TAB_FEATURE: Partial<Record<Tab, Feature>> = { slos: 'reliability.slos', checks: 'reliability.checks', logs: 'reliability.logMetrics', deploys: 'reliability.deploys' };

export default async function ReliabilityPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { slug } = await params;
  const query = await searchParams;
  const [, project, t] = await Promise.all([requireUser(), loadProjectArea(slug, 'reliability'), serverTranslator()]);
  const tabs = openTabs(project.access, TABS, TAB_FEATURE);
  const tab = tabOf(query.tab, tabs);
  if (!tab) notFound();
  const base = `/p/${project.slug}/reliability`;
  const ref = { id: project.id, slug: project.slug };
  const resources = () => prisma.resource.findMany({ where: { projectId: project.id }, select: { id: true, name: true }, orderBy: { name: 'asc' } });

  let body: React.ReactNode = null;
  if (tab === 'slos') {
    const [rows, sources, services] = await Promise.all([sloRows(project.id), sloSources(project.id), traceServices(project.id).catch(() => [])]);
    body = <SlosView project={ref} rows={rows} sources={sources} services={services.map((service) => service.service)} />;
  } else if (tab === 'checks') {
    const [rows, list] = await Promise.all([checkRows(project.id), resources()]);
    body = <ChecksView project={ref} rows={rows} resources={list} />;
  } else if (tab === 'logs') {
    const [rows, list] = await Promise.all([logMetricRows(project.id), logReadableResources(project.id)]);
    body = <LogMetricsView project={ref} rows={rows} resources={list} />;
  } else {
    const [initial, list, settings] = await Promise.all([deploysPage(project.id, null, null), resources(), incidentSettings(project.id)]);
    body = <DeploysView project={ref} initial={initial} resources={list} graceMin={settings.deployGraceMin} endpoint={publicUrl('/api/ingest/deploys') ?? null} />;
  }

  return (
    <div className="page">
      <AutoRefresh when={tab !== 'deploys'} everyMs={30000} />
      <PageHead eyebrow={t('nav.section.observe')} title={t('reliability.title')} lede={t('reliability.lede')} />
      <TabNav label={t('reliability.title')} skeleton="tiles" items={tabs.map((item) => ({ href: item === 'slos' ? base : `${base}?tab=${item}`, label: t(`reliability.tab.${item}`), icon: TAB_ICON[item], on: tab === item }))} />
      {body}
    </div>
  );
}
