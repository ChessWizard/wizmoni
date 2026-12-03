import { timingSafeEqual } from 'node:crypto';
import { prisma } from '@/services/db/client';
import { runFlow } from '@/services/flows/runner';

export const dynamic = 'force-dynamic';

/**
 * The address an outside scheduler calls (Cloud Scheduler, cron, a CI job). The flow's
 * own token authenticates it; no user session is involved.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const flow = await prisma.flow.findUnique({ where: { id } });
  const given = request.headers.get('x-wizmoni-token') ?? '';
  if (!flow) return new Response('not found', { status: 404 });
  const expected = Buffer.from(flow.token);
  const actual = Buffer.from(given);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return new Response('unauthorized', { status: 401 });
  if (!flow.enabled) return Response.json({ outcome: 'SKIPPED', reason: 'disabled' }, { status: 409 });
  const result = await runFlow(flow.id, { type: 'external' });
  return Response.json(result ?? { outcome: 'SKIPPED', reason: 'busy' });
}
