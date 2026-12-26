import { notFound } from 'next/navigation';
import { actionSchema, conditionSchema, triggerSchema } from '@/core/flows/types';
import { requireUser } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';
import { getLocale } from '@/services/panel/locale';
import { serverTranslator } from '@/services/panel/translator';
import { PageHead, Trail } from '@/shared/ui/primitives';
import { FlowEditor } from '@/features/flows/components/flow-editor';
import { flowEditorOptions } from '@/features/flows/load';
import { loadProjectFeature } from '@/features/projects/load';

export default async function EditFlowPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  await requireUser();
  const [project, t, flow] = await Promise.all([loadProjectFeature(slug, 'flows.manage'), serverTranslator(), prisma.flow.findUnique({ where: { id } })]);
  if (!flow || flow.projectId !== project.id) notFound();
  const trigger = triggerSchema.safeParse(flow.trigger);
  const action = actionSchema.safeParse(flow.action);
  const condition = flow.condition ? conditionSchema.safeParse(flow.condition) : null;
  return (
    <div className="page">
      <PageHead eyebrow={<Trail steps={[{ label: t('nav.flows'), href: `/p/${project.slug}/flows` }]} />} title={flow.name} />
      <FlowEditor
        projectId={project.id}
        slug={project.slug}
        options={await flowEditorOptions(project.id, await getLocale())}
        initial={{
          id: flow.id,
          name: flow.name,
          trigger: trigger.success ? trigger.data : { type: 'interval', everySec: 60 },
          condition: condition?.success ? condition.data : null,
          action: action.success ? action.data : { type: 'notify', severity: 'WARN', message: flow.name },
          cooldownSec: flow.cooldownSec,
          dryRun: flow.dryRun,
          enabled: flow.enabled,
        }}
      />
    </div>
  );
}
