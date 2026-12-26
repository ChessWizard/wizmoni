import type { SecurityBlock } from '@prisma/client';
import type { Prisma } from '@prisma/client';
import { describeError } from '@/core/format/errors';
import { parseRange, rangeText } from '@/core/net/cidr';
import type { BlockMethod, BlockOrigin, BlockStatus, BlockTarget, BlockingSettings } from '@/core/security/blocks';
import { ARMOR_ADDRESSES_MAX, ARMOR_FIRST_PRIORITY, ARMOR_LAST_PRIORITY, BLOCK_NOTE, FIREWALL_ADDRESSES_MAX, blockRefusal, blockingReady, cidrText, firewallName, readTarget } from '@/core/security/blocks';
import { prisma } from '@/services/db/client';
import type { ArmorRule } from '@/services/gcp/firewall';
import { addArmorRule, armorRules, createDenyRule, deleteFirewallRule, firewallRule, removeArmorRule, setArmorRanges, setDenyRanges } from '@/services/gcp/firewall';
import { securitySettings } from './scan';

export class BlockError extends Error {
  constructor(
    readonly key: string,
    readonly params: Record<string, string | number> = {},
  ) {
    super(key);
    this.name = 'BlockError';
  }
}

export interface BlockRow {
  id: string;
  address: string;
  method: BlockMethod;
  target: BlockTarget;
  status: BlockStatus;
  reason: string;
  attackId: string | null;
  origin: BlockOrigin;
  createdBy: string | null;
  createdAt: number;
  expiresAt: number | null;
  removedAt: number | null;
  removedBy: string | null;
  error: string | null;
}

export function blockRow(row: SecurityBlock): BlockRow {
  return {
    id: row.id,
    address: row.address,
    method: row.method as BlockMethod,
    target: readTarget(row.target),
    status: row.status as BlockStatus,
    reason: row.reason,
    attackId: row.attackId,
    origin: row.origin as BlockOrigin,
    createdBy: row.createdBy,
    createdAt: row.createdAt.getTime(),
    expiresAt: row.expiresAt?.getTime() ?? null,
    removedAt: row.removedAt?.getTime() ?? null,
    removedBy: row.removedBy,
    error: row.error,
  };
}

const memory = globalThis as typeof globalThis & { __wizmoniBlocks?: Map<string, Promise<unknown>> };
const queue = memory.__wizmoniBlocks ?? new Map<string, Promise<unknown>>();
memory.__wizmoniBlocks = queue;

function inTurn<T>(lane: string, work: () => Promise<T>): Promise<T> {
  const before = queue.get(lane) ?? Promise.resolve();
  const next = before.catch(() => undefined).then(work);
  const settled = next.catch(() => undefined);
  queue.set(lane, settled);
  void settled.then(() => {
    if (queue.get(lane) === settled) queue.delete(lane);
  });
  return next;
}

function laneOf(projectId: string, method: BlockMethod, target: Pick<BlockTarget, 'account' | 'network' | 'policy'>): string {
  if (method === 'gcp_firewall') return `firewall|${target.account}|${target.network}`;
  if (method === 'cloud_armor') return `armor|${target.account}|${target.policy}`;
  return `project|${projectId}`;
}

function sameRule(a: BlockTarget, b: BlockTarget): boolean {
  return a.account === b.account && a.network === b.network && a.policy === b.policy;
}

function enforced(rule: ArmorRule): boolean {
  return rule.preview !== true && /^deny/.test(rule.action ?? '');
}

function ownArmor(rules: readonly ArmorRule[]): ArmorRule[] {
  return rules.filter((rule) => rule.priority >= ARMOR_FIRST_PRIORITY && rule.priority <= ARMOR_LAST_PRIORITY && rule.description === BLOCK_NOTE && rule.match?.versionedExpr === 'SRC_IPS_V1');
}

const rangesOf = (rule: ArmorRule) => rule.match?.config?.srcIpRanges ?? [];

async function addToFirewall(settings: BlockingSettings, range: string, version: 4 | 6): Promise<BlockTarget> {
  const name = firewallName(settings.network, version);
  const target: BlockTarget = { credentialId: settings.credentialId, account: settings.account, network: settings.network, policy: name, priority: null };
  const existing = await firewallRule(settings.credentialId, settings.account, name);
  if (!existing) {
    await createDenyRule(settings.credentialId, settings.account, { name, network: settings.network, ranges: [range], description: BLOCK_NOTE });
    return target;
  }
  const ranges = existing.sourceRanges ?? [];
  if (!existing.denied?.length || existing.direction !== 'INGRESS' || !ranges.length) throw new BlockError('security.block.error.foreignRule', { name });
  if (existing.disabled) throw new BlockError('security.block.error.disabledRule', { name });
  if (ranges.includes(range)) return target;
  if (ranges.length >= FIREWALL_ADDRESSES_MAX) throw new BlockError('security.block.error.full', { count: FIREWALL_ADDRESSES_MAX });
  await setDenyRanges(settings.credentialId, settings.account, name, [...ranges, range]);
  return target;
}

async function addToArmor(settings: BlockingSettings, range: string): Promise<BlockTarget> {
  const rules = await armorRules(settings.credentialId, settings.account, settings.policy);
  const own = ownArmor(rules).filter(enforced);
  const target = (priority: number): BlockTarget => ({ credentialId: settings.credentialId, account: settings.account, network: '', policy: settings.policy, priority });
  const holding = own.find((rule) => rangesOf(rule).includes(range));
  if (holding) return target(holding.priority);
  const room = own.find((rule) => rangesOf(rule).length > 0 && rangesOf(rule).length < ARMOR_ADDRESSES_MAX);
  if (room) {
    await setArmorRanges(settings.credentialId, settings.account, settings.policy, room.priority, [...rangesOf(room), range]);
    return target(room.priority);
  }
  const taken = new Set(rules.map((rule) => rule.priority));
  let priority = ARMOR_FIRST_PRIORITY;
  while (taken.has(priority) && priority <= ARMOR_LAST_PRIORITY) priority += 1;
  if (priority > ARMOR_LAST_PRIORITY) throw new BlockError('security.block.error.full', { count: (ARMOR_LAST_PRIORITY - ARMOR_FIRST_PRIORITY + 1) * ARMOR_ADDRESSES_MAX });
  await addArmorRule(settings.credentialId, settings.account, settings.policy, { priority, ranges: [range], description: BLOCK_NOTE });
  return target(priority);
}

async function removeFromProvider(method: BlockMethod, target: BlockTarget, range: string): Promise<void> {
  if (method === 'gcp_firewall') {
    const rule = await firewallRule(target.credentialId, target.account, target.policy);
    if (!rule) return;
    const left = (rule.sourceRanges ?? []).filter((item) => item !== range);
    if (left.length === (rule.sourceRanges ?? []).length) return;
    if (left.length) await setDenyRanges(target.credentialId, target.account, target.policy, left);
    else await deleteFirewallRule(target.credentialId, target.account, target.policy);
    return;
  }
  if (method === 'cloud_armor') {
    const holding = ownArmor(await armorRules(target.credentialId, target.account, target.policy)).filter((rule) => rangesOf(rule).includes(range));
    for (const rule of holding) {
      const left = rangesOf(rule).filter((item) => item !== range);
      if (left.length) await setArmorRanges(target.credentialId, target.account, target.policy, rule.priority, left);
      else await removeArmorRule(target.credentialId, target.account, target.policy, rule.priority);
    }
  }
}

export interface BlockRequest {
  address: string;
  hours?: number | null;
  reason: string;
  attackId?: string | null;
  origin: BlockOrigin;
  by: string | null;
}

export interface BlockPlan {
  address: string;
  settings: BlockingSettings;
  refusal: string | null;
}

export async function planBlock(projectId: string, address: string): Promise<BlockPlan> {
  const [settings, active] = await Promise.all([securitySettings(projectId), prisma.securityBlock.findMany({ where: { projectId, status: 'ACTIVE' }, select: { address: true } })]);
  const { range, refusal } = blockRefusal(address, settings.watch.allow, active.map((row) => row.address));
  const known = settings.blocking.method === 'manual' || blockingReady(settings.blocking);
  return { address: range ? rangeText(range) : address.trim(), settings: settings.blocking, refusal: refusal ? `security.block.refusal.${refusal}` : known ? null : 'security.block.refusal.notReady' };
}

export async function blockSource(projectId: string, input: BlockRequest, now = Date.now()): Promise<BlockRow> {
  const { blocking } = await securitySettings(projectId);
  return inTurn(laneOf(projectId, blocking.method, blocking), async () => {
    const plan = { ...(await planBlock(projectId, input.address)), settings: blocking };
    if (plan.refusal) throw new BlockError(plan.refusal, { address: plan.address });
    if (input.origin !== 'user') {
      const recent = await prisma.securityBlock.count({ where: { projectId, origin: { not: 'user' }, createdAt: { gte: new Date(now - 3_600_000) } } });
      if (recent >= plan.settings.perHour) throw new BlockError('security.block.refusal.tooMany', { count: plan.settings.perHour });
    }
    const hours = input.hours ?? plan.settings.hours;
    const attack = input.attackId ? await prisma.securityAttack.findFirst({ where: { id: input.attackId, projectId }, select: { id: true } }) : null;
    const data = { projectId, address: plan.address, method: plan.settings.method, reason: input.reason.slice(0, 500), attackId: attack?.id ?? null, origin: input.origin, createdBy: input.by, createdAt: new Date(now), expiresAt: hours > 0 ? new Date(now + hours * 3_600_000) : null };
    const range = cidrText(plan.address);
    const version = parseRange(plan.address)?.version ?? 4;
    try {
      const target: BlockTarget = plan.settings.method === 'gcp_firewall' ? await addToFirewall(plan.settings, range, version) : plan.settings.method === 'cloud_armor' ? await addToArmor(plan.settings, range) : readTarget(null);
      return blockRow(await prisma.securityBlock.create({ data: { ...data, status: 'ACTIVE', target: target as unknown as Prisma.InputJsonValue } }));
    } catch (error) {
      const failure = error instanceof BlockError ? error.key : describeError(error);
      await prisma.securityBlock.create({ data: { ...data, status: 'FAILED', target: readTarget({ credentialId: plan.settings.credentialId, account: plan.settings.account, network: plan.settings.network, policy: plan.settings.policy }) as unknown as Prisma.InputJsonValue, error: failure.slice(0, 1_000) } });
      throw error;
    }
  });
}

export async function liftBlock(projectId: string, blockId: string, by: string | null, status: 'REMOVED' | 'EXPIRED' = 'REMOVED', now = Date.now()): Promise<BlockRow | null> {
  const known = await prisma.securityBlock.findFirst({ where: { id: blockId, projectId, status: 'ACTIVE' }, select: { method: true, target: true } });
  if (!known) return null;
  return inTurn(laneOf(projectId, known.method as BlockMethod, readTarget(known.target)), async () => {
    const row = await prisma.securityBlock.findFirst({ where: { id: blockId, projectId, status: 'ACTIVE' } });
    if (!row) return null;
    const target = readTarget(row.target);
    const same = await prisma.securityBlock.findMany({ where: { address: row.address, method: row.method, status: 'ACTIVE', id: { not: row.id } }, select: { projectId: true, target: true } });
    if (!same.some((other) => (row.method === 'manual' ? other.projectId === projectId : sameRule(readTarget(other.target), target)))) {
      try {
        await removeFromProvider(row.method as BlockMethod, target, cidrText(row.address));
      } catch (error) {
        await prisma.securityBlock.update({ where: { id: row.id }, data: { error: describeError(error).slice(0, 1_000) } });
        throw error;
      }
    }
    return blockRow(await prisma.securityBlock.update({ where: { id: row.id }, data: { status, removedAt: new Date(now), removedBy: by, error: null } }));
  });
}

export async function blockTick(now = Date.now()): Promise<void> {
  const due = await prisma.securityBlock.findMany({ where: { status: 'ACTIVE', expiresAt: { lte: new Date(now) } }, select: { id: true, projectId: true }, take: 100 });
  for (const row of due) await liftBlock(row.projectId, row.id, null, 'EXPIRED', now).catch(() => undefined);
}

export async function listBlocks(projectId: string, input: { attackId?: string; limit?: number } = {}): Promise<BlockRow[]> {
  const rows = await prisma.securityBlock.findMany({ where: { projectId, ...(input.attackId ? { attackId: input.attackId } : {}) }, orderBy: [{ createdAt: 'desc' }], take: input.limit ?? 200 });
  return rows.map(blockRow).sort((a, b) => Number(b.status === 'ACTIVE') - Number(a.status === 'ACTIVE') || b.createdAt - a.createdAt);
}
