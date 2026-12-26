import { apiFeature } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';

export const dynamic = 'force-dynamic';

/** One analysis, polled while it runs; with the playbook behind it when a stored answer was used. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!(await apiFeature('insights.analyses', { analysis: id }))) return new Response('unauthorized', { status: 401 });
  const row = await prisma.analysis.findUnique({ where: { id } });
  if (!row) return new Response('not found', { status: 404 });
  const playbook = row.playbookId ? await prisma.playbook.findUnique({ where: { id: row.playbookId }, select: { id: true, status: true, uses: true, updatedAt: true, model: true, language: true } }) : null;
  const input = (row.input ?? {}) as { effort?: string; label?: string; language?: string };
  return Response.json({
    id: row.id,
    status: row.status,
    engine: row.engine,
    model: row.model,
    kind: row.kind,
    trigger: row.trigger,
    effort: input.effort ?? null,
    label: input.label ?? null,
    language: input.language ?? null,
    reused: row.reused,
    playbook: playbook ? { id: playbook.id, status: playbook.status, uses: playbook.uses, updatedAt: playbook.updatedAt.getTime(), model: playbook.model, language: playbook.language } : null,
    summary: row.summary,
    actions: row.actions,
    text: row.text,
    error: row.error,
    createdAt: row.createdAt.getTime(),
    finishedAt: row.finishedAt?.getTime() ?? null,
  });
}
