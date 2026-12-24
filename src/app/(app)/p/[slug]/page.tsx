import { prisma } from '@/services/db/client';
import { parsePositions } from '@/core/topology/layout';
import { redirect } from 'next/navigation';
import { SEGMENT_AREAS, permits } from '@/core/auth/claims';
import { projectHas } from '@/core/projects/traits';
import { projectLive } from '@/services/live/views';
import { installationSummary } from '@/services/onprem/view';
import { invalidResources } from '@/services/resources/repo';
import { loadProject } from '@/features/projects/load';
import { OverviewScreen } from '@/features/overview/components/overview-screen';
import { PROJECT_SECTIONS, opensItem } from '@/features/shell/nav';

export default async function ProjectOverviewPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const project = await loadProject(slug);
  if (!permits(project.access, 'resources', 'view')) {
    const closed = new Set(PROJECT_SECTIONS.flatMap((section) => section.items).flatMap((item) => (opensItem(item, { environment: project.environment }) ? [] : [item.segment])));
    const segment = Object.entries(SEGMENT_AREAS).find(([key, area]) => key && !closed.has(key) && permits(project.access, area, 'view'))?.[0];
    if (segment) redirect(`/p/${project.slug}/${segment}`);
  }
  const installs = projectHas(project.environment, 'installation') && permits(project.access, 'onprem', 'view');
  const [live, invalid, findings, installation] = await Promise.all([
    projectLive(project.id),
    invalidResources(project.id),
    prisma.finding.findMany({
      where: { projectId: project.id, status: { in: ['OPEN', 'ACKNOWLEDGED'] }, severity: { in: ['CRIT', 'WARN'] } },
      orderBy: [{ severity: 'desc' }, { lastSeenAt: 'desc' }],
      take: 6,
      include: { resource: { select: { name: true } } },
    }),
    installs ? installationSummary(project.id) : null,
  ]);
  return (
    <OverviewScreen
      project={{ id: project.id, slug: project.slug, name: project.name, description: project.description }}
      layout={parsePositions(project.topologyLayout, new Set(live.resources.map((resource) => resource.id)))}
      initial={live}
      invalid={invalid}
      canConfigure={permits(project.access, 'resources', 'configure')}
      installation={installs ? { summary: installation } : null}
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
