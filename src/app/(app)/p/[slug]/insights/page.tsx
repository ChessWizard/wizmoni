import { permits } from '@/core/auth/claims';
import { redirect } from 'next/navigation';
import { signatureOf } from '@/core/claude/playbook';
import { OUTPUT_LANGUAGES } from '@/core/claude/prompts';
import { effectiveParams, RULES } from '@/core/rules/catalog';
import { requireUser } from '@/services/auth/guard';
import { analysesPage, analysisCounts, isAnalysisFilter, playbooksPage } from '@/services/claude/history';
import { prisma } from '@/services/db/client';
import { findingCounts, findingInProject, findingsPage } from '@/services/insights/list';
import { runbooksForFinding } from '@/services/incidents/read';
import { serverTranslator } from '@/services/panel/translator';
import { systemModel } from '@/services/system/model';
import { PageHead } from '@/shared/ui/primitives';
import type { IconName } from '@/shared/ui/icons';
import { loadProjectArea } from '@/features/projects/load';
import { AnalysesView } from '@/features/insights/components/analyses-view';
import { FindingsView } from '@/features/insights/components/findings-view';
import { RulesView } from '@/features/insights/components/rules-view';
import { SystemView } from '@/features/system/components/system-view';
import type { AnalysisFilter } from '@/services/claude/history';
import { TabNav } from '@/shared/ui/tab-nav';

const TABS = ['findings', 'system', 'analyses', 'rules'] as const;
type Tab = (typeof TABS)[number];
const TAB_ICON: Record<Tab, IconName> = { findings: 'alert', system: 'topology', analyses: 'assistant', rules: 'shield' };

export default async function InsightsPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ tab?: string; f?: string; status?: string; analyse?: string; a?: string; kind?: string; view?: string }>;
}) {
  const { slug } = await params;
  const query = await searchParams;
  const [, project, t] = await Promise.all([requireUser(), loadProjectArea(slug, 'insights'), serverTranslator()]);
  if (query.tab === 'capacity') redirect(`/p/${project.slug}/planning?tab=whatif`);
  const tab: Tab = (TABS as readonly string[]).includes(query.tab ?? '') ? (query.tab as Tab) : 'findings';
  const base = `/p/${project.slug}/insights`;
  const canOperate = permits(project.access, 'insights', 'operate');

  let body: React.ReactNode = null;
  if (tab === 'findings') {
    const statusFilter = query.status === 'resolved' || query.status === 'archived' ? query.status : 'active';
    const [first, counts, named] = await Promise.all([
      findingsPage(project.id, statusFilter, null),
      findingCounts(project.id),
      query.f ? findingInProject(project.id, query.f) : Promise.resolve(null),
    ]);
    const focused = named ?? first.items[0] ?? null;
    const stored = focused ? await prisma.playbook.findMany({ where: { projectId: project.id, signature: signatureOf(focused.resourceId, focused.ruleKey) } }) : [];
    const playbooks = OUTPUT_LANGUAGES.flatMap((language) => stored.filter((row) => row.language === language));
    const runbooks = focused ? await runbooksForFinding(project.id, { ruleKey: focused.ruleKey, resourceId: focused.resourceId, kind: focused.resourceKind ?? null, severity: focused.severity }) : [];
    body = (
      <FindingsView
        project={{ id: project.id, slug: project.slug }}
        canOperate={canOperate}
        first={first}
        focused={focused}
        counts={counts}
        statusFilter={statusFilter}
        analyse={query.analyse === '1'}
        runbooks={runbooks.map((runbook) => ({
          id: runbook.id,
          name: runbook.name,
          steps: runbook.steps.map((step) => ({ id: step.id, title: step.title, command: step.action.type === 'command' ? step.action.command : null, url: step.action.type === 'link' ? step.action.url : null })),
        }))}
        playbooks={playbooks.map((row) => ({
          id: row.id,
          status: row.status as 'active' | 'approved' | 'retired',
          uses: row.uses,
          model: row.model,
          updatedAt: row.updatedAt.getTime(),
          lastUsedAt: row.lastUsedAt?.getTime() ?? null,
          language: row.language,
        }))}
      />
    );
  } else if (tab === 'system') {
    const model = await systemModel(project.id);
    body = <SystemView project={{ id: project.id, slug: project.slug }} model={model} canOperate={canOperate} />;
  } else if (tab === 'analyses') {
    const view = query.view === 'playbooks' ? 'playbooks' : 'analyses';
    const filter: AnalysisFilter = isAnalysisFilter(query.kind) ? query.kind : 'all';
    const [analyses, playbooks, counts] = await Promise.all([
      view === 'analyses' ? analysesPage(project.id, filter, null) : Promise.resolve({ items: [], next: null }),
      view === 'playbooks' ? playbooksPage(project.id, null) : Promise.resolve({ items: [], next: null }),
      analysisCounts(project.id),
    ]);
    body = (
      <AnalysesView
        project={{ id: project.id, slug: project.slug }}
        view={view}
        filter={filter}
        analyses={analyses}
        playbooks={playbooks}
        counts={counts}
        selectedId={query.a ?? null}
        canOperate={canOperate}
      />
    );
  } else {
    const overrides = await prisma.ruleOverride.findMany({ where: { projectId: project.id } });
    const byKey = new Map(overrides.map((row) => [row.ruleKey, row]));
    body = (
      <RulesView
        projectId={project.id}
        canConfigure={permits(project.access, 'insights', 'configure')}
        rules={RULES.map((rule) => {
          const override = byKey.get(rule.key);
          return {
            key: rule.key,
            appliesTo: rule.appliesTo,
            category: rule.category,
            defaults: rule.defaults,
            enabled: override ? override.enabled : true,
            params: effectiveParams(rule, override ? { enabled: override.enabled, params: override.params as Record<string, number | string | boolean> } : undefined),
            overridden: Boolean(override),
          };
        })}
      />
    );
  }

  return (
    <div className="page">
      <PageHead eyebrow={t('nav.section.observe')} title={t('insights.title')} lede={t('insights.lede')} />
      <TabNav label={t('insights.title')} skeleton="list" items={TABS.map((item) => ({ href: item === 'findings' ? base : `${base}?tab=${item}`, label: t(`insights.tab.${item}`), icon: TAB_ICON[item], on: tab === item }))} />
      {body}
    </div>
  );
}
