import { notFound } from 'next/navigation';
import { requireUser } from '@/services/auth/guard';
import { listCredentials } from '@/services/credentials/repo';
import { serverTranslator } from '@/services/panel/translator';
import { getResource, listResources } from '@/services/resources/repo';
import { PageHead, Panel } from '@/shared/ui/primitives';
import { loadProject } from '@/features/projects/load';
import { ResourceForm } from '@/features/resources/components/resource-form';
import { DeleteResource } from '@/features/resources/components/delete-resource';
import { memberCandidates } from '@/features/resources/load';

export default async function EditResourcePage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  await requireUser();
  const [project, resource, t] = await Promise.all([loadProject(slug), getResource(id), serverTranslator()]);
  if (!resource || resource.projectId !== project.id) notFound();
  const [credentials, resources] = await Promise.all([listCredentials(project.id), listResources(project.id)]);
  const candidates = memberCandidates(resources);
  return (
    <div className="page">
      <PageHead eyebrow={project.name} title={t('resources.edit', { name: resource.name })} actions={<DeleteResource id={resource.id} name={resource.name} slug={project.slug} />} />
      <Panel>
        <ResourceForm
          projectId={project.id}
          slug={project.slug}
          credentials={credentials.map((item) => ({ id: item.id, name: item.name, label: item.label, kind: item.kind }))}
          candidates={candidates}
          initialMembers={resources.filter((item) => item.clusterId === resource.id).map((item) => item.id)}
          initial={{
            id: resource.id,
            kind: resource.kind,
            name: resource.name,
            description: resource.description ?? '',
            intervalSec: resource.intervalSec,
            enabled: resource.enabled,
            credentialId: resource.credentialId,
            hasSecret: resource.hasSecret,
            secretFields: resource.secretFields,
            config: resource.config,
          }}
        />
      </Panel>
    </div>
  );
}
