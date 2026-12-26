import { requireUser } from '@/services/auth/guard';
import { listCredentials } from '@/services/credentials/repo';
import { listResources } from '@/services/resources/repo';
import { isResourceKind, STACK_TEMPLATES } from '@/core/resources/kinds';
import { serverTranslator } from '@/services/panel/translator';
import { PageHead, Panel, Trail } from '@/shared/ui/primitives';
import { loadProjectFeature } from '@/features/projects/load';
import { ResourceForm } from '@/features/resources/components/resource-form';
import { memberCandidates } from '@/features/resources/load';

export default async function NewResourcePage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ kind?: string; members?: string; template?: string }> }) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  await requireUser();
  const [project, t] = await Promise.all([loadProjectFeature(slug, 'resources.manage'), serverTranslator()]);
  const [credentials, resources] = await Promise.all([listCredentials(project.id), listResources(project.id)]);
  const initialKind = query.kind && isResourceKind(query.kind) ? query.kind : undefined;
  const candidates = memberCandidates(resources);
  const initialMembers = (query.members ?? '').split(',').filter((id) => candidates.some((candidate) => candidate.id === id && !candidate.clusterId && !(initialKind === 'stack' && candidate.stackId)));
  const template = STACK_TEMPLATES.find((item) => item === query.template);
  return (
    <div className="page">
      <PageHead eyebrow={<Trail steps={[{ label: t('nav.resources'), href: `/p/${project.slug}/resources` }]} />} title={t('resources.add')} lede={t('resources.addLede')} />
      <Panel>
        <ResourceForm
          projectId={project.id}
          slug={project.slug}
          credentials={credentials.map((item) => ({ id: item.id, name: item.name, label: item.label, kind: item.kind }))}
          candidates={candidates}
          initialMembers={initialMembers}
          initialKind={initialKind}
          initialStack={template ? { template } : undefined}
        />
      </Panel>
    </div>
  );
}
