import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { can } from '@/core/auth/roles';
import { requireUser } from '@/services/auth/guard';
import { resourceFrame } from '@/services/hosts/frame';
import { getResource, getResourceDraft } from '@/services/resources/repo';
import { loadProject } from '@/features/projects/load';
import { ResourceTabs } from '@/features/resources/components/resource-tabs';
import { InvalidResourceGate } from '@/features/resources/components/invalid-resources';

/** Every page of a resource shares its tabs: overview, explorer, logs, certificates, revisions and settings, as far as the resource has them. */
export default async function ResourceLayout({ children, params }: { children: ReactNode; params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const [, project, resource] = await Promise.all([requireUser(), loadProject(slug), getResource(id)]);
  if (!resource) {
    const draft = await getResourceDraft(id);
    if (!draft || draft.projectId !== project.id || !draft.configIssue) notFound();
    return (
      <InvalidResourceGate slug={project.slug} resource={{ id: draft.id, name: draft.name, kind: draft.kind, issue: draft.configIssue }} canConfigure={can(project.role, 'configure')}>
        {children}
      </InvalidResourceGate>
    );
  }
  if (resource.projectId !== project.id) notFound();
  const frame = await resourceFrame(resource);
  return (
    <>
      <ResourceTabs
        base={`/p/${project.slug}/resources/${resource.id}`}
        kind={resource.kind}
        frame={frame}
        canOperate={can(project.role, 'operate')}
        canConfigure={can(project.role, 'configure')}
        clusterHref={frame.cluster ? `/p/${project.slug}/resources/${frame.cluster.id}` : null}
      />
      {children}
    </>
  );
}
