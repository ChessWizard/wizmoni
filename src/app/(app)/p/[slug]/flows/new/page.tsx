import { flowTemplate, isFlowTemplate } from '@/core/flows/templates';
import { requireUser } from '@/services/auth/guard';
import { getLocale } from '@/services/panel/locale';
import { serverTranslator } from '@/services/panel/translator';
import { PageHead, Trail } from '@/shared/ui/primitives';
import { FlowEditor } from '@/features/flows/components/flow-editor';
import { flowEditorOptions } from '@/features/flows/load';
import { loadProjectFeature } from '@/features/projects/load';

export default async function NewFlowPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ template?: string | string[] }> }) {
  const [{ slug }, { template }] = await Promise.all([params, searchParams]);
  await requireUser();
  const [project, t, locale] = await Promise.all([loadProjectFeature(slug, 'flows.manage'), serverTranslator(), getLocale()]);
  const chosen = isFlowTemplate(template) ? template : null;
  const initial = chosen ? { id: null, name: t(`flow.template.${chosen}.name`), ...flowTemplate(chosen, t('flow.template.breach.message')), condition: null, dryRun: true, enabled: false } : undefined;
  return (
    <div className="page">
      <PageHead eyebrow={<Trail steps={[{ label: t('nav.flows'), href: `/p/${project.slug}/flows` }]} />} title={t('flow.create')} lede={chosen ? t(`flow.template.${chosen}.body`) : t('flow.createLede')} />
      <FlowEditor key={chosen ?? 'new'} projectId={project.id} slug={project.slug} options={await flowEditorOptions(project.id, locale)} initial={initial} />
    </div>
  );
}
