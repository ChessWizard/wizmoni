import { prisma } from '@/services/db/client';
import { notify } from '@/services/notifications/notify';
import { checkTarget } from './deliver';

const EVERY_MS = 55 * 60_000;
const PARALLEL = 3;
const LOST_MS = 15 * 60_000;

export function driftNames(value: unknown): string[] {
  return Array.isArray(value) ? value.flatMap((item) => (item && typeof item === 'object' && typeof (item as { name?: unknown }).name === 'string' ? [(item as { name: string }).name] : [])) : [];
}

async function watchTarget(id: string): Promise<void> {
  const before = await prisma.envTarget.findUnique({ where: { id }, select: { drift: true } });
  await checkTarget(id);
  const after = await prisma.envTarget.findUnique({ where: { id }, include: { environment: { select: { name: true, key: true, stage: true } } } });
  if (!after) return;
  const known = new Set(driftNames(before?.drift));
  const fresh = driftNames(after.drift).filter((name) => !known.has(name));
  if (!fresh.length) return;
  const project = await prisma.project.findUnique({ where: { id: after.projectId }, select: { slug: true } });
  await notify({
    projectId: after.projectId,
    kind: 'environment.drift',
    severity: after.environment.stage === 'production' ? 'WARN' : 'INFO',
    titleKey: 'notif.environment.drift.title',
    bodyKey: 'notif.environment.drift.body',
    params: { environment: after.environment.name, target: after.name, count: fresh.length, names: fresh.slice(0, 5).join(', ') },
    link: `/p/${project?.slug ?? ''}/environments?env=${after.environment.key}&tab=targets`,
  });
}

export async function environmentTick(now = Date.now()): Promise<void> {
  await prisma.envDelivery.updateMany({ where: { status: 'RUNNING', startedAt: { lt: new Date(now - LOST_MS) } }, data: { status: 'FAILED', error: 'env.error.interrupted', endedAt: new Date(now) } });
  const due = await prisma.envTarget.findMany({
    where: { deliveredAt: { not: null }, AND: [{ OR: [{ checkedAt: null }, { checkedAt: { lt: new Date(now - EVERY_MS) } }] }, { OR: [{ busyUntil: null }, { busyUntil: { lt: new Date(now) } }] }] },
    orderBy: { checkedAt: 'asc' },
    take: 60,
    select: { id: true },
  });
  for (let at = 0; at < due.length; at += PARALLEL) {
    await Promise.all(due.slice(at, at + PARALLEL).map((target) => watchTarget(target.id).catch(() => undefined)));
  }
}
