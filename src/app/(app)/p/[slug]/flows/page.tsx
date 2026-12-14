import { can } from '@/core/auth/roles';
import { actionSchema, conditionSchema, triggerSchema } from '@/core/flows/types';
import { requireUser } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';
import { publicUrl } from '@/services/paths';
import { listResources } from '@/services/resources/repo';
import { loadProject } from '@/features/projects/load';
import { FlowsScreen } from '@/features/flows/components/flows-screen';

export default async function FlowsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [, project] = await Promise.all([requireUser(), loadProject(slug)]);
  const [flows, runs, resources, policies] = await Promise.all([
    prisma.flow.findMany({ where: { projectId: project.id }, orderBy: { createdAt: 'asc' } }),
    prisma.flowRun.findMany({ where: { projectId: project.id }, orderBy: { at: 'desc' }, take: 60, include: { flow: { select: { name: true } } } }),
    listResources(project.id),
    prisma.backupPolicy.findMany({ where: { projectId: project.id }, select: { id: true, name: true } }),
  ]);
  const names: Record<string, string> = {};
  for (const resource of resources) names[resource.id] = resource.name;
  for (const policy of policies) names[policy.id] = policy.name;
  const canConfigure = can(project.role, 'configure');
  return (
    <FlowsScreen
      project={{ id: project.id, slug: project.slug }}
      names={names}
      canOperate={can(project.role, 'operate')}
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
      runs={runs.map((run) => {
        const detail = (run.detail ?? {}) as { params?: Record<string, string | number>; error?: string; cause?: string };
        return {
          id: run.id,
          flowName: run.flow.name,
          outcome: run.outcome,
          reasonKey: run.reasonKey,
          params: { flow: run.flow.name, ...(detail.params ?? {}) },
          error: detail.error ?? null,
          cause: detail.cause ?? '',
          at: run.at.getTime(),
        };
      })}
    />
  );
}
