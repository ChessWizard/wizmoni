import { notFound } from 'next/navigation';
import { allows, permits } from '@/core/auth/claims';
import { isGroup } from '@/core/resources/kinds';
import { requireUser } from '@/services/auth/guard';
import { getResource } from '@/services/resources/repo';
import { listAttacks } from '@/services/security/attacks';
import { runningScan } from '@/services/security/engine';
import { scanRunDetail, scanRuns, securityPosture } from '@/services/security/scans';
import { loadProjectFeature } from '@/features/projects/load';
import { ResourceSecurity } from '@/features/security/components/resource-security';
import { SecurityClaude } from '@/features/security/components/security-claude';
import { resourceScope, scanOptions } from '@/features/security/load';

export default async function ResourceSecurityPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const [, project, resource] = await Promise.all([requireUser(), loadProjectFeature(slug, 'resources.security'), getResource(id)]);
  if (!resource || resource.projectId !== project.id || !permits(project.access, 'security', 'view')) notFound();
  const scope = await resourceScope(resource);
  const active = runningScan(project.id);
  const [posture, attacks, runs, running, options] = await Promise.all([
    securityPosture(project.id, scope),
    allows(project.access, 'security.attacks') ? listAttacks(project.id, { resourceId: scope, limit: 10 }) : null,
    allows(project.access, 'security.scans') ? scanRuns(project.id, { resourceId: scope, limit: 6 }) : null,
    active ? scanRunDetail(project.id, active) : null,
    scanOptions(project.id),
  ]);
  return (
    <ResourceSecurity
      projectId={project.id}
      slug={project.slug}
      resource={{ id: resource.id, name: resource.name }}
      group={isGroup(resource.kind)}
      posture={posture}
      attacks={attacks?.rows ?? null}
      runs={runs?.rows.filter((run) => run.status !== 'RUNNING') ?? null}
      running={running?.run ?? null}
      resources={options.resources}
      channels={options.channels}
      extra={<SecurityClaude projectId={project.id} slug={project.slug} subject={{ type: 'resource', id: resource.id }} title={resource.name} />}
    />
  );
}
