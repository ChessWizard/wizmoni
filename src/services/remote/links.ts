import { randomInt } from 'node:crypto';
import type { Prisma, RemoteLink } from '@prisma/client';
import { can } from '@/core/onprem/access';
import type { RemoteState } from '@/core/remote/model';
import { GRANTS, readState, remoteKeysIn } from '@/core/remote/model';
import { audit } from '@/services/audit/log';
import { decryptSecret, encryptSecret } from '@/services/auth/crypto';
import { prisma } from '@/services/db/client';
import { peekLive } from '@/services/live/cache';
import { OnpremError } from '@/services/onprem/errors';
import type { ConnectedServer } from '@/services/onprem/installations';
import { remoteAway, remoteChanged, remoteOpened } from '@/services/onprem/notices';
import type { SessionEvents } from './tunnel';
import { RemoteSession, closeLinkSessions, confirmLinkSessions, keepSession, sessionForKey } from './tunnel';
import { answerHandshake, checkCode, newPair } from './wire';

const KEY_LETTERS = 'abcdefghijkmnpqrstuvwxyz23456789';
const KEY_LENGTH = 14;
const SEEN_EVERY_MS = 60_000;
export const AWAY_AFTER_MS = 15 * 60_000;

const WITH_PLACE = { server: { include: { installation: { include: { product: true } } } } } as const;
export type LinkWithPlace = Prisma.RemoteLinkGetPayload<{ include: typeof WITH_PLACE }>;

function newKey(): string {
  return Array.from({ length: KEY_LENGTH }, () => KEY_LETTERS[randomInt(KEY_LETTERS.length)]).join('');
}

export function readAgentKey(value: unknown): Buffer {
  const key = typeof value === 'string' && value.length <= 64 ? Buffer.from(value, 'base64') : null;
  if (!key || key.length !== 32 || key.every((byte) => byte === 0)) throw new OnpremError('remote.error.key');
  return key;
}

export function codeOfLink(link: Pick<RemoteLink, 'agentKey' | 'bridgeKey'>): string {
  return checkCode(Buffer.from(link.agentKey, 'base64'), Buffer.from(link.bridgeKey, 'base64'));
}

export async function openLink(server: ConnectedServer, agentKey: unknown, address: string | null): Promise<{ id: string; key: string; code: string }> {
  if (!can(server.installation.access, 'remote')) throw new OnpremError('onprem.error.accessClosed');
  const theirs = readAgentKey(agentKey).toString('base64');
  const ours = newPair();
  const before = await prisma.remoteLink.findUnique({ where: { serverId: server.id } });
  if (before) closeLinkSessions(before.id, 'renewed');
  const fresh = {
    agentKey: theirs,
    bridgeKey: ours.publicKey.toString('base64'),
    bridgeSecret: encryptSecret(ours.privateKey.toString('base64')),
    address,
    state: {},
    confirmedAt: null,
    confirmedBy: null,
    connectedAt: null,
    lastSeenAt: null,
    awayAt: null,
    endedAt: null,
    endedBy: null,
  };
  const link = await prisma.remoteLink.upsert({ where: { serverId: server.id }, create: { serverId: server.id, key: newKey(), ...fresh }, update: fresh });
  await audit('onprem.remote.opened', { server: server.name, renewed: before !== null, address }, { projectId: server.installation.projectId });
  await remoteOpened(server.installation, server.name);
  return { id: link.id, key: link.bridgeKey, code: codeOfLink(link) };
}

function samePolicy(a: RemoteState, b: RemoteState): boolean {
  const policy = (state: RemoteState) => JSON.stringify([state.allow, state.until, state.paused, state.ended, state.console]);
  return policy(a) === policy(b);
}

async function record(link: LinkWithPlace, before: RemoteState, state: RemoteState, first: boolean): Promise<void> {
  if (samePolicy(before, state)) return;
  const { installation } = link.server;
  await audit('onprem.remote.policy', { server: link.server.name, allow: state.allow, until: state.until, paused: state.paused, ended: state.ended, console: state.console }, { projectId: installation.projectId });
  if (!first) await remoteChanged(installation, link.server.name, before, state);
}

async function readAgain(projectId: string, key: string): Promise<void> {
  const resources = await prisma.resource.findMany({ where: { projectId, enabled: true }, select: { id: true, config: true } });
  for (const { id, config } of resources) {
    const live = peekLive(id);
    if (live && live.status !== 'UP' && remoteKeysIn(config).includes(key)) live.collectedAt = null;
  }
}

function eventsFor(link: LinkWithPlace): SessionEvents {
  const { projectId } = link.server.installation;
  const quietly = (work: Promise<unknown>) => void work.catch((error: unknown) => console.error(`[wizmoni] remote access: ${error instanceof Error ? error.message : String(error)}`));
  return {
    proven: (session) => {
      quietly(
        (async () => {
          const row = await prisma.remoteLink.findUnique({ where: { id: link.id } });
          if (!row) return;
          const before = readState(row.state);
          const now = new Date();
          await prisma.remoteLink.updateMany({ where: { id: link.id }, data: { state: session.state as unknown as Prisma.InputJsonValue, address: session.address, connectedAt: now, lastSeenAt: now, awayAt: null } });
          await record(link, before, session.state, row.connectedAt === null);
          if (row.confirmedAt) await readAgain(projectId, link.key);
        })(),
      );
    },
    told: (session, before) => {
      quietly(
        (async () => {
          await prisma.remoteLink.updateMany({ where: { id: link.id }, data: { state: session.state as unknown as Prisma.InputJsonValue, lastSeenAt: new Date() } });
          await record(link, before, session.state, false);
        })(),
      );
    },
    ended: (session, reason) => {
      quietly(prisma.remoteLink.updateMany({ where: { id: link.id }, data: { lastSeenAt: new Date(session.seenAt) } }));
      if (reason === 'left') quietly(audit('onprem.remote.left', { server: link.server.name }, { projectId }));
    },
  };
}

export type Greeting = { message: string } | { problem: 'unknown' | 'ended' | 'closed' | 'keys' };

export async function greet(linkId: unknown, message: unknown, address: string | null): Promise<Greeting> {
  if (typeof linkId !== 'string' || linkId.length > 60 || typeof message !== 'string') return { problem: 'unknown' };
  const link = await prisma.remoteLink.findUnique({ where: { id: linkId }, include: WITH_PLACE });
  if (!link) return { problem: 'unknown' };
  if (link.endedAt || link.server.revokedAt) return { problem: 'ended' };
  if (!can(link.server.installation.access, 'remote')) return { problem: 'closed' };
  const secret = decryptSecret(link.bridgeSecret);
  if (!secret) throw new Error('The key of the remote access cannot be read.');
  const self = { publicKey: Buffer.from(link.bridgeKey, 'base64'), privateKey: Buffer.from(secret, 'base64') };
  let session: RemoteSession;
  let answer: Buffer;
  try {
    const opened = answerHandshake(self, Buffer.from(link.agentKey, 'base64'), link.id, Buffer.from(message, 'base64'), (id) => Buffer.from(JSON.stringify({ session: id })));
    session = new RemoteSession(
      opened.reply,
      { id: link.id, serverId: link.serverId, projectId: link.server.installation.projectId, key: link.key, confirmed: link.confirmedAt !== null },
      address,
      readState(JSON.parse(opened.asked.toString('utf8'))),
      opened.up,
      opened.down,
      eventsFor(link),
    );
    answer = opened.answer;
  } catch {
    return { problem: 'keys' };
  }
  keepSession(session);
  return { message: answer.toString('base64') };
}

const written = new Map<string, number>();

export async function noteSeen(linkId: string, now = Date.now()): Promise<void> {
  if (now - (written.get(linkId) ?? 0) < SEEN_EVERY_MS) return;
  written.set(linkId, now);
  const seen = await prisma.remoteLink.updateMany({ where: { id: linkId, endedAt: null }, data: { lastSeenAt: new Date(now) } });
  if (!seen.count) closeLinkSessions(linkId, 'ended');
}

export async function closeInstallation(installationId: string): Promise<void> {
  const links = await prisma.remoteLink.findMany({ where: { server: { installationId } }, select: { id: true } });
  for (const link of links) closeLinkSessions(link.id, 'ended');
}

async function linkOfServer(serverId: string): Promise<LinkWithPlace> {
  const link = await prisma.remoteLink.findUnique({ where: { serverId }, include: WITH_PLACE });
  if (!link) throw new OnpremError('remote.error.none');
  return link;
}

export async function linkIn(projectId: string, serverId: string): Promise<LinkWithPlace> {
  const link = await linkOfServer(serverId);
  if (link.server.installation.projectId !== projectId) throw new OnpremError('remote.error.none');
  return link;
}

export async function confirmLink(projectId: string, serverId: string, code: string, actor: string): Promise<LinkWithPlace> {
  const link = await linkIn(projectId, serverId);
  if (link.endedAt) throw new OnpremError('remote.error.ended');
  if (codeOfLink(link) !== code) throw new OnpremError('remote.error.code');
  await prisma.remoteLink.update({ where: { id: link.id }, data: { confirmedAt: new Date(), confirmedBy: actor } });
  confirmLinkSessions(link.id);
  if (sessionForKey(link.key)) await readAgain(projectId, link.key);
  return link;
}

export async function endLink(serverId: string, by: string | null): Promise<LinkWithPlace | null> {
  const link = await prisma.remoteLink.findUnique({ where: { serverId }, include: WITH_PLACE });
  if (!link || link.endedAt) return null;
  await prisma.remoteLink.update({ where: { id: link.id }, data: { endedAt: new Date(), endedBy: by, awayAt: null } });
  closeLinkSessions(link.id, 'ended');
  return link;
}

export async function noticeAway(now = Date.now()): Promise<number> {
  const links = await prisma.remoteLink.findMany({ where: { endedAt: null, awayAt: null, connectedAt: { not: null }, lastSeenAt: { lt: new Date(now - AWAY_AFTER_MS) } }, include: WITH_PLACE });
  let told = 0;
  for (const link of links) {
    const state = readState(link.state);
    const closed = state.paused || state.ended || state.stopped || (state.until !== null && Date.parse(state.until) <= now);
    if (sessionForKey(link.key) || closed || !can(link.server.installation.access, 'remote')) continue;
    const moved = await prisma.remoteLink.updateMany({ where: { id: link.id, awayAt: null }, data: { awayAt: new Date(now) } });
    if (moved.count !== 1) continue;
    told += 1;
    await remoteAway(link.server.installation, link.server.name, Math.round((now - (link.lastSeenAt?.getTime() ?? now)) / 60_000));
  }
  return told;
}

export const GRANT_ORDER = GRANTS;
