import { unitRange } from '@/core/costs/unit';
import type { Feature } from '@/core/auth/features';
import { openTabs, tabOf } from '@/core/auth/tabs';
import { notFound } from 'next/navigation';
import { requireUser } from '@/services/auth/guard';
import { cloudAccounts } from '@/services/cloud/accounts';
import { budgetRows, budgetServices, mainCurrency } from '@/services/costs/budgets';
import { sourceStatuses } from '@/services/costs/read';
import { savingRows } from '@/services/costs/savings';
import { costSettings } from '@/services/costs/settings';
import { unitCostReport } from '@/services/costs/unit';
import { serverTranslator } from '@/services/panel/translator';
import type { IconName } from '@/shared/ui/icons';
import { PageHead } from '@/shared/ui/primitives';
import { BudgetsView } from '@/features/costs/components/budgets-view';
import { CostsScreen } from '@/features/costs/components/costs-screen';
import { SavingsView } from '@/features/costs/components/savings-view';
import { SourcesTab } from '@/features/costs/components/sources-tab';
import { UnitView } from '@/features/costs/components/unit-view';
import { costResources, costsInitial, costsManage } from '@/features/costs/load';
import { loadProjectArea } from '@/features/projects/load';
import { TabNav } from '@/shared/ui/tab-nav';

const TABS = ['overview', 'budgets', 'unit', 'savings', 'sources'] as const;
type Tab = (typeof TABS)[number];
const TAB_ICON: Record<Tab, IconName> = { overview: 'activity', budgets: 'target', unit: 'gauge', savings: 'coins', sources: 'cloud' };
const TAB_FEATURE: Partial<Record<Tab, Feature>> = { budgets: 'costs.budgets', savings: 'costs.savings' };

export default async function CostsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ slug }, search] = await Promise.all([params, searchParams]);
  const [, project, t] = await Promise.all([requireUser(), loadProjectArea(slug, 'costs'), serverTranslator()]);
  const requested = typeof search.tab === 'string' ? search.tab : '';
  const tabs = openTabs(project.access, TABS, TAB_FEATURE);
  const tab = tabOf(requested, tabs);
  if (!tab) notFound();
  const base = `/p/${project.slug}/costs`;

  let body: React.ReactNode = null;
  if (tab === 'overview') {
    body = <CostsScreen embedded projectId={project.id} slug={project.slug} scope={{ type: 'project' }} initial={costsInitial(search)} resources={await costResources(project.id)} />;
  } else if (tab === 'budgets') {
    const [budgets, resources, services, currency, settings] = await Promise.all([budgetRows(project.id), costResources(project.id), budgetServices(project.id), mainCurrency(project.id), costSettings(project.id)]);
    body = <BudgetsView projectId={project.id} budgets={budgets} resources={resources} services={services} currency={currency} settings={settings} />;
  } else if (tab === 'unit') {
    const [report, settings] = await Promise.all([unitCostReport(project.id, unitRange(typeof search.range === 'string' ? search.range : undefined)), costSettings(project.id)]);
    body = <UnitView projectId={project.id} slug={project.slug} report={report} settings={settings} />;
  } else if (tab === 'savings') {
    const [rows, settings, targets] = await Promise.all([savingRows(project.id), costSettings(project.id), cloudAccounts(project.id)]);
    body = <SavingsView projectId={project.id} slug={project.slug} rows={rows} scan={settings.lastScan} accounts={targets.map((target) => target.label)} settings={settings} />;
  } else {
    const [manage, status, resources] = await Promise.all([costsManage(project.id), sourceStatuses(project.id), costResources(project.id)]);
    body = <SourcesTab project={{ id: project.id, slug: project.slug }} manage={manage} status={status} resources={resources} />;
  }

  return (
    <div className="page">
      <PageHead eyebrow={t('nav.section.operate')} title={t('costs.title')} lede={t('costs.lede')} />
      <TabNav label={t('costs.title')} skeleton="chart" items={tabs.map((item) => ({ href: item === 'overview' ? base : `${base}?tab=${item}`, label: t(`costs.tab.${item}`), icon: TAB_ICON[item], on: tab === item }))} />
      {body}
    </div>
  );
}
