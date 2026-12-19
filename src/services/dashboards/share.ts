import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { Dashboard, DashboardShare } from '@prisma/client';
import type { Role } from '@/core/auth/roles';
import type { ShareAccess, ShareDenial, ShareInput } from '@/core/dashboards/share';
import { SHARE_ACCESS, SHARE_TOKEN, SHARE_UNLOCK_SECONDS, clientIp, networksOf, shareDecision } from '@/core/dashboards/share';
import { projectRoleOf } from '@/services/auth/access';
import { decryptJson, encryptJson } from '@/services/auth/crypto';
import { hashPassword, verifyPassword } from '@/services/auth/password';
import { serverSecret } from '@/services/auth/secret';
import { currentUser } from '@/services/auth/session';
import { prisma } from '@/services/db/client';
import { publicUrl } from '@/services/paths';
import type { DomainCheck } from '@/services/status/domains';
import { DOMAIN_TOKEN_PATH, checkDomain } from '@/services/status/domains';

export interface ShareView {
  access: ShareAccess;
  path: string;
  url: string | null;
  domain: string | null;
  domainUrl: string | null;
  networks: string[];
  expiresAt: number | null;
  allowRange: boolean;
  allowExport: boolean;
  passwordSet: boolean;
  views: number;
  lastViewedAt: number | null;
  checkPath: string;
  checkToken: string;
}

export function shareTokenHash(token: string): string {
  return createHmac('sha256', serverSecret()).update(`dashboard-share:${token}`).digest('hex');
}

export function shareDomainToken(shareId: string): string {
  return createHash('sha256').update(`${shareId}:dashboard-domain`).digest('hex').slice(0, 32);
}

function newToken(): string {
  return randomBytes(24).toString('base64url');
}

export function shareToken(share: Pick<DashboardShare, 'tokenSealed'>): string | null {
  const sealed = decryptJson<{ token?: unknown }>(share.tokenSealed);
  return typeof sealed?.token === 'string' && SHARE_TOKEN.test(sealed.token) ? sealed.token : null;
}

function accessOf(value: string): ShareAccess {
  return (SHARE_ACCESS as readonly string[]).includes(value) ? (value as ShareAccess) : 'off';
}

function view(share: DashboardShare): ShareView | null {
  const token = shareToken(share);
  if (!token) return null;
  const path = `/d/${token}`;
  return {
    access: accessOf(share.access),
    path,
    url: publicUrl(path) ?? null,
    domain: share.domain,
    domainUrl: share.domain ? `https://${share.domain}/` : null,
    networks: networksOf(share.networks),
    expiresAt: share.expiresAt ? share.expiresAt.getTime() : null,
    allowRange: share.allowRange,
    allowExport: share.allowExport,
    passwordSet: Boolean(share.passwordHash),
    views: share.views,
    lastViewedAt: share.lastViewedAt ? share.lastViewedAt.getTime() : null,
    checkPath: DOMAIN_TOKEN_PATH,
    checkToken: shareDomainToken(share.id),
  };
}

export async function shareOf(dashboardId: string): Promise<ShareView | null> {
  const share = await prisma.dashboardShare.findUnique({ where: { dashboardId } });
  return share ? view(share) : null;
}

export class ShareError extends Error {}

export async function saveShare(dashboardId: string, input: ShareInput, userId: string): Promise<ShareView> {
  if (input.domain) {
    const [status, help] = await Promise.all([prisma.statusPage.findFirst({ where: { domain: input.domain }, select: { id: true } }), prisma.helpCenter.findFirst({ where: { domain: input.domain }, select: { id: true } })]);
    if (status || help) throw new ShareError('dashboards.share.error.domainTaken');
  }
  const data = {
    access: input.access,
    domain: input.domain,
    networks: input.networks,
    expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
    allowRange: input.allowRange,
    allowExport: input.allowExport,
    ...(input.password === undefined ? {} : { passwordHash: input.password === null ? null : await hashPassword(input.password) }),
  };
  try {
    const existing = await prisma.dashboardShare.findUnique({ where: { dashboardId }, select: { id: true } });
    const saved = existing
      ? await prisma.dashboardShare.update({ where: { dashboardId }, data })
      : await (async () => {
          const token = newToken();
          return prisma.dashboardShare.create({ data: { ...data, dashboardId, tokenHash: shareTokenHash(token), tokenSealed: encryptJson({ token }), createdById: userId } });
        })();
    const result = view(saved);
    if (!result) throw new ShareError('dashboards.share.error.token');
    return result;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ShareError('dashboards.share.error.domainTaken');
    throw error;
  }
}

export async function rotateShare(dashboardId: string): Promise<ShareView | null> {
  const token = newToken();
  const saved = await prisma.dashboardShare.update({ where: { dashboardId }, data: { tokenHash: shareTokenHash(token), tokenSealed: encryptJson({ token }), views: 0, lastViewedAt: null } }).catch(() => null);
  return saved ? view(saved) : null;
}

export async function removeShare(dashboardId: string): Promise<void> {
  await prisma.dashboardShare.deleteMany({ where: { dashboardId } });
}

export interface ResolvedShare {
  share: DashboardShare;
  dashboard: Dashboard;
}

export async function resolveShare(token: string): Promise<ResolvedShare | null> {
  if (!SHARE_TOKEN.test(token)) return null;
  const share = await prisma.dashboardShare.findUnique({ where: { tokenHash: shareTokenHash(token) }, include: { dashboard: true } });
  if (!share) return null;
  const { dashboard, ...rest } = share;
  return { share: rest, dashboard };
}

export async function recordShareView(shareId: string): Promise<void> {
  await prisma.dashboardShare.update({ where: { id: shareId }, data: { views: { increment: 1 }, lastViewedAt: new Date() } }).catch(() => undefined);
}

export async function shareActor(share: Pick<DashboardShare, 'createdById'>, projectId: string): Promise<{ id: string; role: Role } | null> {
  if (!share.createdById) return null;
  const user = await prisma.user.findUnique({ where: { id: share.createdById }, select: { id: true, role: true, disabled: true } }).catch(() => null);
  if (!user || user.disabled) return null;
  const role = await projectRoleOf({ id: user.id, role: user.role as Role }, projectId);
  return role ? { id: user.id, role } : null;
}

export async function checkShareDomain(dashboardId: string): Promise<DomainCheck | null> {
  const share = await prisma.dashboardShare.findUnique({ where: { dashboardId }, select: { id: true, domain: true } });
  if (!share?.domain) return null;
  return checkDomain(share.domain, shareDomainToken(share.id));
}

const UNLOCK_FAILURES = 10;
const UNLOCK_WINDOW_MS = 15 * 60_000;

interface UnlockFailures {
  count: number;
  since: number;
}

const unlockGlobal = globalThis as typeof globalThis & { __wizmoniShareUnlock?: Map<string, UnlockFailures> };
const unlockFailures = (unlockGlobal.__wizmoniShareUnlock ??= new Map<string, UnlockFailures>());

export function shareUnlockCookie(shareId: string): string {
  return `wizmoni_share_${shareId}`;
}

function unlockSignature(share: Pick<DashboardShare, 'id' | 'passwordHash'>, expires: number): string {
  return createHmac('sha256', serverSecret()).update(`dashboard-share-unlock:${share.id}:${share.passwordHash ?? ''}:${expires}`).digest('hex');
}

export function shareUnlockValue(share: Pick<DashboardShare, 'id' | 'passwordHash'>, now = Date.now()): string {
  const expires = Math.floor(now / 1000) + SHARE_UNLOCK_SECONDS;
  return `${expires}.${unlockSignature(share, expires)}`;
}

export function shareUnlocked(share: Pick<DashboardShare, 'id' | 'passwordHash'>, value: string | undefined, now = Date.now()): boolean {
  if (!share.passwordHash) return true;
  const [expiresText, signature] = (value ?? '').split('.');
  const expires = Number(expiresText);
  if (!signature || !/^[0-9a-f]{64}$/.test(signature) || !/^\d{1,12}$/.test(expiresText) || expires * 1000 <= now) return false;
  const expected = Buffer.from(unlockSignature(share, expires), 'hex');
  const actual = Buffer.from(signature, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function requestCookie(requestHeaders: { get(name: string): string | null }, name: string): string | undefined {
  for (const part of (requestHeaders.get('cookie') ?? '').split(';')) {
    const index = part.indexOf('=');
    if (index > 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return undefined;
}

export function shareUnlockHeader(share: Pick<DashboardShare, 'id' | 'passwordHash'>, secure: boolean, now = Date.now()): string {
  return `${shareUnlockCookie(share.id)}=${shareUnlockValue(share, now)}; Path=/; Max-Age=${SHARE_UNLOCK_SECONDS}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}

export async function viewerDenial(share: DashboardShare, requestHeaders: { get(name: string): string | null }, options: { ignorePassword?: boolean } = {}): Promise<ShareDenial | null> {
  const viewer = await currentUser().catch(() => null);
  const unlocked = options.ignorePassword || shareUnlocked(share, requestCookie(requestHeaders, shareUnlockCookie(share.id)));
  return shareDecision({ access: share.access, expiresAt: share.expiresAt, networks: networksOf(share.networks), locked: Boolean(share.passwordHash) }, { signedIn: Boolean(viewer), ip: clientIp(requestHeaders), unlocked });
}

export type UnlockResult = 'ok' | 'wrong' | 'tooMany';

export async function unlockShare(share: Pick<DashboardShare, 'id' | 'passwordHash'>, password: string, ip: string | null, now = Date.now()): Promise<UnlockResult> {
  if (!share.passwordHash) return 'ok';
  const key = `${share.id}:${ip ?? 'unknown'}`;
  const failures = unlockFailures.get(key);
  const recent = failures && now - failures.since < UNLOCK_WINDOW_MS ? failures : null;
  if (recent && recent.count >= UNLOCK_FAILURES) return 'tooMany';
  if (await verifyPassword(password, share.passwordHash)) {
    unlockFailures.delete(key);
    return 'ok';
  }
  unlockFailures.set(key, recent ? { count: recent.count + 1, since: recent.since } : { count: 1, since: now });
  if (unlockFailures.size > 10_000) {
    for (const [entry, value] of unlockFailures) if (now - value.since >= UNLOCK_WINDOW_MS) unlockFailures.delete(entry);
  }
  return 'wrong';
}
