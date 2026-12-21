import { permits } from '@/core/auth/claims';
import { actionSchema, conditionSchema, triggerSchema } from '@/core/flows/types';
import { requireUser } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';
import { flowRunsPage } from '@/services/flows/history';
import { publicUrl } from '@/services/paths';
import { listResources } from '@/services/resources/repo';
import { loadProjectArea } from '@/features/projects/load';
import { FlowsScreen } from '@/features/flows/components/flows-screen';

export default async function FlowsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ flow?: string }> }) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const [, project] = await Promise.all([requireUser(), loadProjectArea(slug, 'flows')]);
  const [flows, resources, policies, repositories, links, slos] = await Promise.all([
    prisma.flow.findMany({ where: { projectId: project.id }, orderBy: { createdAt: 'asc' } }),
    listResources(project.id),
    prisma.backupPolicy.findMany({ where: { projectId: project.id }, select: { id: true, name: true } }),
    prisma.codeRepository.findMany({ where: { projectId: project.id }, select: { id: true, owner: true, name: true } }),
    prisma.repoLink.findMany({ where: { projectId: project.id }, select: { id: true, resource: { select: { name: true } } } }),
    prisma.slo.findMany({ where: { projectId: project.id }, select: { id: true, name: true } }),
  ]);
  const runFilter = flows.find((flow) => flow.id === query.flow)?.id ?? null;
  const runs = await flowRunsPage(project.id, { flowId: runFilter });
  const names: Record<string, string> = {};
  for (const resource of resources) names[resource.id] = resource.name;
  for (const policy of policies) names[policy.id] = policy.name;
  for (const repository of repositories) names[repository.id] = `${repository.owner}/${repository.name}`;
  for (const link of links) names[link.id] = link.resource.name;
  for (const slo of slos) names[slo.id] = slo.name;
  const canConfigure = permits(project.access, 'flows', 'configure');
  return (
    <FlowsScreen
      key={runFilter ?? 'all'}
      project={{ id: project.id, slug: project.slug }}
      names={names}
      canOperate={permits(project.access, 'flows', 'operate')}
      canConfigure={canConfigure}
      publicBase={publicUrl() ?? 'http://localhost:3200'}
      flows={flows.map((flow) => ({
        id: flow.id,
        name: flow.name,
        enabled: flow.enabled,
        dryRun: flow.dryRun,
        trigger: triggerSchema.safeParse(flow.trigger).data ?? null,
        condition: flow.condition ? conditionSchema.safeParse(flow.condition).data ?? null : null,
        action: actionSchema.safeParse(flow.action).data ?? null,
        cooldownSec: flow.cooldownSec,
        token: canConfigure ? flow.token : null,
        lastRunAt: flow.lastRunAt?.getTime() ?? null,
        lastActedAt: flow.lastActedAt?.getTime() ?? null,
      }))}
      runs={runs}
      runFilter={runFilter}
    />
  );
}
