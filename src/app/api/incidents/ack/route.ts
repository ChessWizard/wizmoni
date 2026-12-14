import { z } from 'zod';
import { audit } from '@/services/audit/log';
import { prisma } from '@/services/db/client';
import { readAckToken } from '@/services/incidents/links';
import { acknowledgeIncident } from '@/services/incidents/manager';

export const dynamic = 'force-dynamic';

const bodySchema = z.object({ token: z.string().min(1).max(2000) });

export async function POST(request: Request) {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'ack.error.invalid' }, { status: 400 });
  const claim = readAckToken(parsed.data.token);
  if (!claim) return Response.json({ error: 'ack.error.invalid' }, { status: 400 });
  if (claim.expiresAt < Date.now()) return Response.json({ error: 'ack.error.expired' }, { status: 400 });
  const user = claim.userId ? await prisma.user.findUnique({ where: { id: claim.userId }, select: { id: true, disabled: true } }) : null;
  if (claim.userId && (!user || user.disabled)) return Response.json({ error: 'ack.error.invalid' }, { status: 400 });
  const incident = await acknowledgeIncident(claim.incidentId, user?.id ?? null, 'link');
  if (!incident) return Response.json({ error: 'ack.error.missing' }, { status: 404 });
  await audit('incident.acknowledged', { number: incident.number, via: 'link' }, { projectId: incident.projectId, userId: user?.id ?? null });
  return Response.json({ ok: true, status: incident.status });
}
