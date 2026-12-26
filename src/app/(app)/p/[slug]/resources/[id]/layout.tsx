import { allows, permits } from '@/core/auth/claims';
import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { requireUser } from '@/services/auth/guard';
import { resourceFrame } from '@/services/hosts/frame';
import { getResource, getResourceDraft } from '@/services/resources/repo';
import { serverTranslator } from '@/services/panel/translator';
import { PageFrameProvider } from '@/shared/ui/page-frame';
import { Trail } from '@/shared/ui/primitives';
import { loadProjectArea } from '@/features/projects/load';
import { ResourceTabs } from '@/features/resources/components/resource-tabs';
import { InvalidResourceGate } from '@/features/resources/components/invalid-resources';

/** Every page of a resource shares its tabs: overview, explorer, logs, certificates, revisions and settings, as far as the resource has them. */
export default async function ResourceLayout({ children, params }: { children: ReactNode; params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const [, project, resource] = await Promise.all([requireUser(), loadProjectArea(slug, 'resources'), getResource(id)]);
  if (!resource) {
    const draft = await getResourceDraft(id);
    if (!draft || draft.projectId !== project.id || !draft.configIssue) notFound();
    return (
      <InvalidResourceGate slug={project.slug} resource={{ id: draft.id, name: draft.name, kind: draft.kind, issue: draft.configIssue }}>
        {children}
      </InvalidResourceGate>
    );
  }
  if (resource.projectId !== project.id) notFound();
  const [frame, t] = await Promise.all([resourceFrame(resource), serverTranslator()]);
  return (
    <PageFrameProvider
      eyebrow={<Trail steps={[{ label: t('nav.resources'), href: `/p/${project.slug}/resources` }]} />}
      title={resource.name}
      tabs={
        <ResourceTabs
          base={`/p/${project.slug}/resources/${resource.id}`}
          kind={resource.kind}
          frame={frame}
          clusterHref={frame.cluster ? `/p/${project.slug}/resources/${frame.cluster.id}` : null}
          stackHref={frame.stack ? `/p/${project.slug}/resources/${frame.stack.id}` : null}
          backups={permits(project.access, 'backups', 'view')}
          security={allows(project.access, 'resources.security') && permits(project.access, 'security', 'view')}
          remoteHref={frame.remote && allows(project.access, 'onprem.remote') ? `/p/${project.slug}/onprem?tab=remote` : null}
        />
      }
    >
      {children}
    </PageFrameProvider>
  );
}
