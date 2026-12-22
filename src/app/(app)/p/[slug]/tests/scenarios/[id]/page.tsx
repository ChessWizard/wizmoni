import { permits } from '@/core/auth/claims';
import { notFound } from 'next/navigation';
import { blankScenario } from '@/core/tests/generate';
import type { ScenarioType } from '@/core/tests/model';
import { SCENARIO_TYPES } from '@/core/tests/model';
import { requireUser } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';
import { serverTranslator } from '@/services/panel/translator';
import { baseUrlOf } from '@/services/tests/facts';
import { runRows } from '@/services/tests/runs';
import { scenarioDetail } from '@/services/tests/scenarios';
import { PageHead, Trail } from '@/shared/ui/primitives';
import { loadProjectArea } from '@/features/projects/load';
import { ScenarioEditor } from '@/features/tests/components/scenario-editor';

export default async function ScenarioPage({ params, searchParams }: { params: Promise<{ slug: string; id: string }>; searchParams: Promise<{ type?: string; resource?: string; run?: string }> }) {
  const { slug, id } = await params;
  const query = await searchParams;
  const [, project, t] = await Promise.all([requireUser(), loadProjectArea(slug, 'tests'), serverTranslator()]);
  const resources = await prisma.resource.findMany({ where: { projectId: project.id, enabled: true }, select: { id: true, name: true, kind: true }, orderBy: { name: 'asc' } });
  const canOperate = permits(project.access, 'tests', 'operate');
  const canConfigure = permits(project.access, 'tests', 'configure');
  const ref = { id: project.id, slug: project.slug };
  const eyebrow = <Trail steps={[{ label: t('nav.tests'), href: `/p/${project.slug}/tests` }, { label: t('tests.tab.scenarios'), href: `/p/${project.slug}/tests?tab=scenarios` }]} />;

  if (id === 'new') {
    if (!canOperate) notFound();
    const type: ScenarioType = (SCENARIO_TYPES as readonly string[]).includes(query.type ?? '') ? (query.type as ScenarioType) : 'smoke';
    const resource = resources.find((item) => item.id === query.resource) ?? null;
    const base = resource ? await baseUrlOf(project.id, resource.id) : '';
    const initial = blankScenario(type, resource, base);
    return (
      <div className="page">
        <PageHead eyebrow={eyebrow} title={t('tests.scenarios.new')} lede={t('tests.editor.lede')} />
        <ScenarioEditor project={ref} scenario={null} initial={initial} resources={resources} runs={[]} canOperate={canOperate} canConfigure={canConfigure} openRun={false} />
      </div>
    );
  }

  const scenario = await scenarioDetail(project.id, id);
  if (!scenario) notFound();
  const runs = await runRows(project.id, { scenarioId: scenario.id, limit: 20 });
  return (
    <div className="page">
      <PageHead eyebrow={eyebrow} title={scenario.name} lede={t('tests.editor.lede')} />
      <ScenarioEditor project={ref} scenario={scenario} initial={scenario.input} resources={resources} runs={runs} canOperate={canOperate} canConfigure={canConfigure} openRun={query.run === '1'} />
    </div>
  );
}
