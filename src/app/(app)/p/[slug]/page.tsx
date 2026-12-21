import { prisma } from '@/services/db/client';
import { parsePositions } from '@/core/topology/layout';
import { redirect } from 'next/navigation';
import { SEGMENT_AREAS, permits } from '@/core/auth/claims';
import { projectLive } from '@/services/live/views';
import { invalidResources } from '@/services/resources/repo';
import { loadProject } from '@/features/projects/load';
import { OverviewScreen } from '@/features/overview/components/overview-screen';

export default async function ProjectOverviewPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const project = await loadProject(slug);
  if (!permits(project.access, 'resources', 'view')) {
    const segment = Object.entries(SEGMENT_AREAS).find(([key, area]) => key && permits(project.access, area, 'view'))?.[0];
    if (segment) redirect(`/p/${project.slug}/${segment}`);
  }
  const [live, invalid, findings] = await Promise.all([
    projectLive(project.id),
    invalidResources(project.id),
    prisma.finding.findMany({
      where: { projectId: project.id, status: { in: ['OPEN', 'ACKNOWLEDGED'] }, severity: { in: ['CRIT', 'WARN'] } },
      orderBy: [{ severity: 'desc' }, { lastSeenAt: 'desc' }],
      take: 6,
      include: { resource: { select: { name: true } } },
    }),
  ]);
  return (
    <OverviewScreen
      project={{ id: project.id, slug: project.slug, name: project.name, description: project.description }}
      layout={parsePositions(project.topologyLayout, new Set(live.resources.map((resource) => resource.id)))}
      initial={live}
      invalid={invalid}
      canConfigure={permits(project.access, 'resources', 'configure')}
      findings={findings.map((finding) => ({
        id: finding.id,
        ruleKey: finding.ruleKey,
        severity: finding.severity,
        params: finding.params as Record<string, string | number>,
        resourceName: finding.resource?.name ?? null,
        lastSeenAt: finding.lastSeenAt.getTime(),
      }))}
    />
  );
}
