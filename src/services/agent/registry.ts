import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { Agent } from '@prisma/client';
import type { AgentClaudeReport, AgentHello } from '@/core/agent/protocol';
import type { AgentSandboxReport } from '@/core/agent/sandbox';
import { sandboxReport } from '@/core/agent/sandbox';
import { PAIRING_ALPHABET, PAIRING_CODE_LENGTH, PAIRING_TTL_MS, isAgentOnline, normalisePairingCode } from '@/core/agent/protocol';
import { serverSecret } from '@/services/auth/secret';
import { prisma } from '@/services/db/client';

/**
 * The register of paired machines. A code read off the screen and typed into a terminal
 * buys a machine a bearer token; wizmoni keeps only the token's HMAC and the machine keeps
 * the token in a file only its owner can read. Nothing here runs anything.
 */
function digest(value: string): string {
  return createHmac('sha256', serverSecret()).update(value).digest('base64url');
}

function sameDigest(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function newPairingCode(): string {
  let code = '';
  for (let index = 0; index < PAIRING_CODE_LENGTH; index += 1) code += PAIRING_ALPHABET[randomInt(PAIRING_ALPHABET.length)];
  return code;
}

/** A fresh code for one person; any unused code they had stops working, so the one on screen is the only one. */
export async function openPairing(userId: string, label?: string | null): Promise<{ code: string; expiresAt: Date }> {
  await prisma.agentPairing.deleteMany({ where: { userId, usedAt: null } });
  const code = newPairingCode();
  const expiresAt = new Date(Date.now() + PAIRING_TTL_MS);
  await prisma.agentPairing.create({ data: { userId, codeHash: digest(code), label: label?.trim() || null, expiresAt } });
  return { code, expiresAt };
}

export async function cancelPairing(userId: string): Promise<void> {
  await prisma.agentPairing.deleteMany({ where: { userId, usedAt: null } });
}

export async function pendingPairing(userId: string): Promise<{ expiresAt: Date } | null> {
  const row = await prisma.agentPairing.findFirst({ where: { userId, usedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' } });
  return row ? { expiresAt: row.expiresAt } : null;
}

/** Redeem a code. A wrong code and an expired one answer the same, so guessing learns nothing. */
export async function redeemPairing(input: {
  code: string;
  hostname: string;
  platform: string;
  agentVersion: string;
  protocol: number;
}): Promise<{ agent: Agent; token: string; userName: string; userEmail: string } | null> {
  const code = normalisePairingCode(input.code);
  if (code.length !== PAIRING_CODE_LENGTH) return null;
  const row = await prisma.agentPairing.findUnique({ where: { codeHash: digest(code) }, include: { user: true } });
  if (!row || row.usedAt || row.expiresAt < new Date() || row.user.disabled) return null;
  const claimed = await prisma.agentPairing.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
  if (claimed.count === 0) return null;
  const token = randomBytes(32).toString('base64url');
  const agent = await prisma.agent.create({
    data: {
      userId: row.userId,
      name: (row.label || input.hostname || 'machine').slice(0, 80),
      tokenHash: digest(token),
      hostname: input.hostname || null,
      platform: input.platform || null,
      version: input.agentVersion || null,
      protocol: input.protocol,
      lastSeenAt: new Date(),
    },
  });
  return { agent, token, userName: row.user.name, userEmail: row.user.email };
}

/** The machine behind a bearer token; a revoked machine or a disabled person reads as none. */
export async function agentForToken(token: string | null): Promise<Agent | null> {
  if (!token) return null;
  const hash = digest(token);
  const agent = await prisma.agent.findUnique({ where: { tokenHash: hash }, include: { user: true } });
  if (!agent || agent.revokedAt || agent.user.disabled) return null;
  return sameDigest(agent.tokenHash, hash) ? agent : null;
}

export function bearer(header: string | null): string | null {
  if (!header) return null;
  const [scheme, value] = header.split(' ');
  return scheme?.toLowerCase() === 'bearer' && value ? value.trim() : null;
}

function claudeReport(value: unknown): AgentClaudeReport {
  const raw = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const text = (key: string, max: number) => (typeof raw[key] === 'string' ? (raw[key] as string).slice(0, max) : undefined);
  return {
    available: raw.available === true,
    version: text('version', 80),
    path: text('path', 400),
    email: text('email', 200),
    name: text('name', 200),
    flags: Array.isArray(raw.flags) ? raw.flags.filter((flag): flag is string => typeof flag === 'string').slice(0, 20) : [],
    loggedIn: typeof raw.loggedIn === 'boolean' ? raw.loggedIn : undefined,
    authMethod: text('authMethod', 40),
  };
}

export function claudeOf(agent: Pick<Agent, 'claude'>): AgentClaudeReport {
  return claudeReport(agent.claude);
}

/** The heartbeat, and what the machine says about its Claude Code. */
export async function recordHello(agentId: string, hello: AgentHello): Promise<Agent> {
  return prisma.agent.update({
    where: { id: agentId },
    data: {
      hostname: String(hello.hostname ?? '').slice(0, 120) || null,
      platform: String(hello.platform ?? '').slice(0, 60) || null,
      version: String(hello.agentVersion ?? '').slice(0, 40) || null,
      protocol: Number(hello.protocol) || 1,
      claude: claudeReport(hello.claude) as object,
      sandbox: sandboxReport(hello.sandbox) as object,
      lastSeenAt: new Date(),
    },
  });
}

export function sandboxOf(agent: Pick<Agent, 'sandbox'>): AgentSandboxReport {
  return sandboxReport(agent.sandbox);
}

export async function touchAgent(agentId: string): Promise<void> {
  await prisma.agent.update({ where: { id: agentId }, data: { lastSeenAt: new Date() } });
}

export async function listAgents(userId: string): Promise<Agent[]> {
  return prisma.agent.findMany({ where: { userId, revokedAt: null }, orderBy: [{ lastSeenAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }] });
}

export async function revokeAgent(userId: string, agentId: string): Promise<boolean> {
  const result = await prisma.agent.updateMany({ where: { id: agentId, userId, revokedAt: null }, data: { revokedAt: new Date() } });
  if (result.count) await prisma.agentJob.updateMany({ where: { agentId, state: { in: ['QUEUED', 'CLAIMED'] } }, data: { state: 'EXPIRED', endedAt: new Date(), error: 'machine removed' } });
  return result.count > 0;
}

export async function renameAgent(userId: string, agentId: string, name: string): Promise<boolean> {
  const result = await prisma.agent.updateMany({ where: { id: agentId, userId, revokedAt: null }, data: { name: name.trim().slice(0, 80) } });
  return result.count > 0;
}

/** Online, with Claude Code that answers and is not known to be signed out. */
export function agentReady(agent: Pick<Agent, 'lastSeenAt' | 'claude' | 'revokedAt'>, now = Date.now()): boolean {
  const claude = claudeOf(agent);
  return !agent.revokedAt && isAgentOnline(agent.lastSeenAt, now) && claude.available && claude.loggedIn !== false;
}

/** This person's machine that is online and has Claude Code, the most recently seen first. */
export async function readyAgentFor(userId: string): Promise<Agent | null> {
  const agents = await listAgents(userId);
  return agents.find((agent) => agentReady(agent)) ?? null;
}
