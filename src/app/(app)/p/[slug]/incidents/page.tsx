import { allows, permits } from '@/core/auth/claims';
import Link from 'next/link';
import { allRuleKeys } from '@/core/rules/catalog';
import type { Feature } from '@/core/auth/features';
import { openTabs, tabOf } from '@/core/auth/tabs';
import { notFound } from 'next/navigation';
import { requireUser } from '@/services/auth/guard';
import type { IncidentFilter } from '@/services/incidents/read';
import { incidentCounts, incidentDirectory, incidentsPage, maintenanceRows, policyRows, runbookRows, scheduleRows, silenceRows } from '@/services/incidents/read';
import { serverTranslator } from '@/services/panel/translator';
import { AutoRefresh } from '@/shared/ui/auto-refresh';
import { Icon } from '@/shared/ui/icons';
import type { IconName } from '@/shared/ui/icons';
import { PageHead } from '@/shared/ui/primitives';
import { EscalationView } from '@/features/incidents/components/escalation-view';
import { IncidentsList } from '@/features/incidents/components/incidents-list';
import { OnCallView } from '@/features/incidents/components/oncall-view';
import { RunbooksView } from '@/features/incidents/components/runbooks-view';
import { SilencesView } from '@/features/incidents/components/silences-view';
import { loadProjectArea } from '@/features/projects/load';
import { TabNav } from '@/shared/ui/tab-nav';

const TABS = ['incidents', 'runbooks', 'silences', 'oncall', 'escalation'] as const;
type Tab = (typeof TABS)[number];
const TAB_ICON: Record<Tab, IconName> = { incidents: 'incident', runbooks: 'book', silences: 'mute', oncall: 'calendar', escalation: 'phone' };
const TAB_FEATURE: Partial<Record<Tab, Feature>> = { runbooks: 'incidents.runbooks', silences: 'incidents.silences', oncall: 'incidents.oncall', escalation: 'incidents.escalation' };

export default async function IncidentsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ tab?: string; filter?: string }> }) {
  const { slug } = await params;
  const query = await searchParams;
  const [, project, t] = await Promise.all([requireUser(), loadProjectArea(slug, 'incidents'), serverTranslator()]);
  const tabs = openTabs(project.access, TABS, TAB_FEATURE);
  const tab = tabOf(query.tab, tabs);
  if (!tab) notFound();
  const base = `/p/${project.slug}/incidents`;
  const ruleKeys = allRuleKeys();
  const ref = { id: project.id, slug: project.slug };

  let body: React.ReactNode = null;
  if (tab === 'incidents') {
    const filter: IncidentFilter = query.filter === 'resolved' || query.filter === 'all' || query.filter === 'archived' ? query.filter : 'active';
    const [first, counts, directory] = await Promise.all([incidentsPage(project.id, filter, null), incidentCounts(project.id), incidentDirectory(project.id)]);
    body = (
      <>
        <AutoRefresh when={filter === 'active' || filter === 'all'} everyMs={15000} />
        <IncidentsList project={ref} first={first} filter={filter} counts={counts} resources={directory.resources} policies={directory.policies} />
      </>
    );
  } else if (tab === 'runbooks') {
    const [rows, directory] = await Promise.all([runbookRows(project.id), incidentDirectory(project.id)]);
    body = <RunbooksView project={ref} rows={rows} directory={directory} ruleKeys={ruleKeys} />;
  } else if (tab === 'silences') {
    const [silences, windows, directory] = await Promise.all([silenceRows(project.id), maintenanceRows(project.id), incidentDirectory(project.id)]);
    body = <SilencesView project={ref} silences={silences} windows={windows} directory={directory} ruleKeys={ruleKeys} />;
  } else if (tab === 'oncall') {
    const [rows, directory] = await Promise.all([scheduleRows(project.id), incidentDirectory(project.id)]);
    body = <OnCallView project={ref} rows={rows} directory={directory} />;
  } else {
    const [rows, directory] = await Promise.all([policyRows(project.id), incidentDirectory(project.id)]);
    body = <EscalationView project={ref} rows={rows} directory={directory} />;
  }

  return (
    <div className="page">
      <PageHead
        eyebrow={t('nav.section.respond')}
        title={t('incidents.title')}
        lede={t('incidents.lede')}
        actions={
          allows(project.access, 'incidents.settings') && permits(project.access, 'settings', 'view') ? (
            <Link className="btn btn-ghost" href={`/p/${project.slug}/settings?tab=incidents`}>
              <Icon name="settings" size={14} />
              {t('incidents.settings')}
            </Link>
          ) : null
        }
      />
      <TabNav label={t('incidents.title')} skeleton="list" items={tabs.map((item) => ({ href: item === 'incidents' ? base : `${base}?tab=${item}`, label: t(`incidents.tab.${item}`), icon: TAB_ICON[item], on: tab === item }))} />
      {body}
    </div>
  );
}
