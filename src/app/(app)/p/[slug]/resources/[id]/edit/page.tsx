import { notFound } from 'next/navigation';
import { allows } from '@/core/auth/claims';
import type { ResourceConfig } from '@/core/resources/kinds';
import { requireUser } from '@/services/auth/guard';
import { listCredentials } from '@/services/credentials/repo';
import { serverTranslator } from '@/services/panel/translator';
import { getResourceDraft, listResources } from '@/services/resources/repo';
import { Notice, PageHead, Panel, Trail } from '@/shared/ui/primitives';
import { loadProjectFeature } from '@/features/projects/load';
import { ResourceForm } from '@/features/resources/components/resource-form';
import { DeleteResource } from '@/features/resources/components/delete-resource';
import { memberCandidates } from '@/features/resources/load';

export default async function EditResourcePage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  await requireUser();
  const [project, resource, t] = await Promise.all([loadProjectFeature(slug, 'resources.manage'), getResourceDraft(id), serverTranslator()]);
  if (!resource || resource.projectId !== project.id) notFound();
  const [credentials, resources] = await Promise.all([listCredentials(project.id), listResources(project.id)]);
  const candidates = memberCandidates(resources);
  return (
    <div className="page">
      <PageHead eyebrow={<Trail steps={[{ label: t('nav.resources'), href: `/p/${project.slug}/resources` }]} />} title={resource.name} lede={t('resources.editLede')} actions={allows(project.access, 'resources.manage.delete') ? <DeleteResource id={resource.id} name={resource.name} slug={project.slug} /> : null} />
      {resource.configIssue ? (
        <Notice tone="warn">
          <div className="stack-xs">
            <strong>{t('resources.invalid.one')}</strong>
            <span className="small">{t('resources.invalid.editBody')}</span>
            <span className="xs mono">{resource.configIssue}</span>
          </div>
        </Notice>
      ) : null}
      <Panel>
        <ResourceForm
          projectId={project.id}
          slug={project.slug}
          credentials={credentials.map((item) => ({ id: item.id, name: item.name, label: item.label, kind: item.kind }))}
          candidates={candidates}
          initialMembers={resources.filter((item) => item.clusterId === resource.id || item.stackId === resource.id).map((item) => item.id)}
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
            config: resource.config as ResourceConfig,
          }}
        />
      </Panel>
    </div>
  );
}
