import { audit } from '@/services/audit/log';
import { verifyPassword } from '@/services/auth/password';
import { prisma } from '@/services/db/client';
import { EnvError } from './errors';
import type { EnvironmentWithStore } from './values';
import { valueAt } from './values';

const WINDOW_MS = 15 * 60_000;
const MAX_FAILURES = 5;

export async function revealValue(environment: EnvironmentWithStore, entryId: string, version: number | null, user: { id: string }, password: string): Promise<{ key: string; value: string }> {
  if (!environment.revealable) throw new EnvError('env.reveal.error.off');
  const entry = await prisma.envEntry.findFirst({ where: { id: entryId, environmentId: environment.id } });
  if (!entry || entry.version === 0) throw new EnvError('env.error.entryMissing');
  const failures = await prisma.auditEvent.count({ where: { kind: 'env.reveal.refused', userId: user.id, at: { gt: new Date(Date.now() - WINDOW_MS) } } });
  if (failures >= MAX_FAILURES) throw new EnvError('env.reveal.error.wait');
  const account = await prisma.user.findUnique({ where: { id: user.id }, select: { passwordHash: true } });
  const detail = { environment: environment.name, key: entry.key, version: version ?? entry.version };
  if (!account || !(await verifyPassword(password, account.passwordHash))) {
    await audit('env.reveal.refused', detail, { projectId: environment.projectId, userId: user.id });
    throw new EnvError('env.reveal.error.password');
  }
  const value = await valueAt(environment, entry, version ?? entry.version);
  await audit('env.revealed', detail, { projectId: environment.projectId, userId: user.id });
  return { key: entry.key, value };
}
