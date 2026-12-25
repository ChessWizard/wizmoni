import { remoteTarget } from '@/core/remote/model';
import { prisma } from '@/services/db/client';
import { agentChangeSettings, agentSettings, agentTask } from '@/services/remote/agent';
import type { RemoteTask } from '@/services/remote/agent';
import { EnvError } from '../errors';
import { printOf } from '../prints';
import type { TargetAdapter, TargetRow } from './types';

const LOOK_EVERY_MS = 2_000;
const PATIENCE_MS = 270_000;
const CHANGED = 'changed';
const OUTCOMES: Record<number, string> = { 2: 'env.error.customerServerReturned', 3: 'env.error.customerServerIll', 4: 'env.error.customerServerCut' };
const ILL = /^Not healthy with the new settings: (.+)\.$/;

const closed = new WeakMap<TargetRow, string[]>();

async function serverOf(row: TargetRow): Promise<{ projectId: string; serverId: string }> {
  const address = (row.resource?.config as { address?: unknown } | null | undefined)?.address;
  const key = typeof address === 'string' ? remoteTarget(address)?.key : undefined;
  const link = key ? await prisma.remoteLink.findUnique({ where: { key }, select: { serverId: true } }) : null;
  if (!link) throw new EnvError('env.error.customerServer');
  return { projectId: row.projectId, serverId: link.serverId };
}

async function settled(projectId: string, serverId: string, id: string): Promise<RemoteTask> {
  const until = Date.now() + PATIENCE_MS;
  let lost: unknown = null;
  while (Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, LOOK_EVERY_MS));
    try {
      const task = await agentTask(projectId, serverId, id);
      lost = null;
      if (task.state === 'done' || task.state === 'failed') return task;
    } catch (error) {
      lost = error;
    }
  }
  if (lost) throw lost;
  throw new EnvError('env.error.customerServerLate');
}

export const customerServerTarget: TargetAdapter = {
  async read(row) {
    const { projectId, serverId } = await serverOf(row);
    const { names, fixed } = await agentSettings(projectId, serverId);
    closed.set(row, fixed);
    return {
      exists: true,
      warnings: [],
      values: Object.entries(names).map(([name, { tag, same }]) => ({ name, kind: null, value: null, print: tag ? (same ? tag : CHANGED) : null, updatedAt: null })),
    };
  },

  async apply(row, input) {
    const { projectId, serverId } = await serverOf(row);
    const names = [...input.set, ...input.remove].map((item) => item.name);
    if (input.dryRun) {
      const fixed = closed.get(row) ?? (await agentSettings(projectId, serverId)).fixed;
      const refused = names.filter((name) => fixed.includes(name));
      if (refused.length) throw new EnvError('env.error.customerServerFixed', refused.join(', '));
      return { detail: {}, warnings: [] };
    }
    const id = await agentChangeSettings(projectId, serverId, input.set.map((item) => ({ name: item.name, value: item.value, tag: printOf(item.value) })), input.remove.map((item) => item.name));
    const task = await settled(projectId, serverId, id);
    if (task.state === 'failed') {
      const reason = task.output.trim().slice(-280);
      throw new EnvError(OUTCOMES[task.code] ?? 'env.error.customerServerFailed', ILL.exec(reason)?.[1] ?? (reason || `${task.code}`));
    }
    return { detail: { task: id }, warnings: [] };
  },
};
