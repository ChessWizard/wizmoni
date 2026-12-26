import { allows } from '@/core/auth/claims';
import { actionSchema, conditionSchema, triggerSchema } from '@/core/flows/types';
import { requireUser } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';
import { flowRunsPage } from '@/services/flows/history';
import { publicUrl } from '@/services/paths';
import { getLocale } from '@/services/panel/locale';
import { flowNames } from '@/features/flows/load';
import { loadProjectArea } from '@/features/projects/load';
import { FlowsScreen } from '@/features/flows/components/flows-screen';

export default async function FlowsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ flow?: string }> }) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const [, project] = await Promise.all([requireUser(), loadProjectArea(slug, 'flows')]);
  const [flows, names] = await Promise.all([prisma.flow.findMany({ where: { projectId: project.id }, orderBy: { createdAt: 'asc' } }), getLocale().then((locale) => flowNames(project.id, locale))]);
  const runFilter = flows.find((flow) => flow.id === query.flow)?.id ?? null;
  const runs = await flowRunsPage(project.id, { flowId: runFilter });
  const showsTokens = allows(project.access, 'flows.manage.tokens');
  return (
    <FlowsScreen
      key={runFilter ?? 'all'}
      project={{ id: project.id, slug: project.slug }}
      names={names}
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
        token: showsTokens ? flow.token : null,
        lastRunAt: flow.lastRunAt?.getTime() ?? null,
        lastActedAt: flow.lastActedAt?.getTime() ?? null,
      }))}
      runs={runs}
      runFilter={runFilter}
    />
  );
}
