import type { NotificationKind } from '@/core/notifications/types';
import { prisma } from '@/services/db/client';
import { notify } from './notify';

/**
 * Tell the project's channels about a change made to a system outside wizmoni from a wizmoni
 * screen: who changed what, on which resource, with a link to the page where it can be seen and
 * undone. The audit log keeps the full record; this is the heads-up. It never fails the change.
 */
export async function notifyChange(input: {
  resource: { id: string; name: string; projectId: string };
  kind: Extract<NotificationKind, `change.${string}`>;
  titleKey: string;
  bodyKey: string;
  params: Record<string, string | number>;
  page: 'revisions' | 'executions' | 'certificates';
  by: { name: string; email: string };
}): Promise<void> {
  try {
    const project = await prisma.project.findUnique({ where: { id: input.resource.projectId }, select: { slug: true } });
    if (!project) return;
    await notify({
      projectId: input.resource.projectId,
      kind: input.kind,
      severity: 'INFO',
      titleKey: input.titleKey,
      bodyKey: input.bodyKey,
      params: { resource: input.resource.name, by: input.by.name || input.by.email, ...input.params },
      link: `/p/${project.slug}/resources/${input.resource.id}/${input.page}`,
    });
  } catch {
    // The change is done and audited; a notification that cannot be sent must not undo that answer.
  }
}
