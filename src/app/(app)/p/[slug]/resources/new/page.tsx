import { requireUser } from '@/services/auth/guard';
import { listCredentials } from '@/services/credentials/repo';
import { serverTranslator } from '@/services/panel/translator';
import { PageHead, Panel } from '@/shared/ui/primitives';
import { loadProject } from '@/features/projects/load';
import { ResourceForm } from '@/features/resources/components/resource-form';

export default async function NewResourcePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  await requireUser();
  const [project, t] = await Promise.all([loadProject(slug), serverTranslator()]);
  const credentials = await listCredentials(project.id);
  return (
    <div className="page">
      <PageHead eyebrow={project.name} title={t('resources.add')} lede={t('resources.addLede')} />
      <Panel>
        <ResourceForm projectId={project.id} slug={project.slug} credentials={credentials.map((item) => ({ id: item.id, name: item.name, label: item.label, kind: item.kind }))} />
      </Panel>
    </div>
  );
}
