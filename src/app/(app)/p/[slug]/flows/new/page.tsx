import { requireUser } from '@/services/auth/guard';
import { serverTranslator } from '@/services/panel/translator';
import { PageHead, Trail } from '@/shared/ui/primitives';
import { FlowEditor } from '@/features/flows/components/flow-editor';
import { flowEditorOptions } from '@/features/flows/load';
import { loadProjectArea } from '@/features/projects/load';

export default async function NewFlowPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  await requireUser();
  const [project, t] = await Promise.all([loadProjectArea(slug, 'flows'), serverTranslator()]);
  return (
    <div className="page">
      <PageHead eyebrow={<Trail steps={[{ label: t('nav.flows'), href: `/p/${project.slug}/flows` }]} />} title={t('flow.create')} lede={t('flow.createLede')} />
      <FlowEditor projectId={project.id} slug={project.slug} options={await flowEditorOptions(project.id)} />
    </div>
  );
}
