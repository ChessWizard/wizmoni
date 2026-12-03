import { prisma } from '@/services/db/client';

/** Record an action that changed something. Failures to record never block the action. */
export async function audit(
  kind: string,
  detail: Record<string, unknown>,
  scope: { projectId?: string | null; userId?: string | null } = {},
): Promise<void> {
  try {
    await prisma.auditEvent.create({
      data: { kind, detail: detail as object, projectId: scope.projectId ?? null, userId: scope.userId ?? null },
    });
  } catch {
  }
}
