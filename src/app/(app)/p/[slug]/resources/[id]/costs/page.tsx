import { permits } from '@/core/auth/claims';
import { notFound } from 'next/navigation';
import { requireUser } from '@/services/auth/guard';
import { budgetRows } from '@/services/costs/budgets';
import { savingRows } from '@/services/costs/savings';
import { getResource } from '@/services/resources/repo';
import { loadProjectArea } from '@/features/projects/load';
import { CostsScreen } from '@/features/costs/components/costs-screen';
import { ResourceCostExtras } from '@/features/costs/components/resource-extras';
import { costResources, costsInitial } from '@/features/costs/load';

export default async function ResourceCostsPage({ params, searchParams }: { params: Promise<{ slug: string; id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ slug, id }, search] = await Promise.all([params, searchParams]);
  const [, project, resource] = await Promise.all([requireUser(), loadProjectArea(slug, 'resources'), getResource(id)]);
  if (!resource || resource.projectId !== project.id || resource.kind === 'endpoint' || resource.kind === 'machine') notFound();
  const [resources, budgets, savings] = await Promise.all([costResources(project.id), budgetRows(project.id), savingRows(project.id)]);
  const members = new Set([resource.id, ...resources.filter((item) => item.clusterId === resource.id).map((item) => item.id)]);
  return (
    <CostsScreen
      projectId={project.id}
      slug={project.slug}
      scope={{ type: 'resource', resourceId: resource.id, name: resource.name }}
      initial={costsInitial(search, { group: 'service' })}
      resources={resources}
      canConfigure={permits(project.access, 'resources', 'configure')}
    >
      <ResourceCostExtras
        slug={project.slug}
        budgets={budgets.filter((budget) => budget.scope === 'resource' && budget.resourceId === resource.id)}
        savings={savings.filter((row) => row.dismissedAt === null && row.resourceId !== null && members.has(row.resourceId))}
      />
    </CostsScreen>
  );
}
