import { createHash, createHmac, createPublicKey, randomBytes, timingSafeEqual, verify } from 'node:crypto';
import type { JsonWebKey, KeyObject } from 'node:crypto';
import type { User } from '@prisma/client';
import { safeReturnPath } from '@/core/auth/return-path';
import type { IdClaims, SsoInput, SsoSettings } from '@/core/auth/sso';
import { claimsProblem, identityProblem, normalizeIssuer, parseDomains, parseRoleMap, roleMapText, signInRole, ssoSettingsSchema, syncedRole } from '@/core/auth/sso';
import { audit } from '@/services/audit/log';
import { decryptSecret, encryptSecret } from '@/services/auth/crypto';
import { prisma } from '@/services/db/client';
import { publicUrl } from '@/services/paths';
import { BASE_PATH } from '@/shared/lib/base-path';
import { enterInvited, invitationState } from './invitations';
import { serverSecret } from './secret';
import { createSession } from './session';

const KEY = 'sso';
const FLOW_MS = 10 * 60_000;
const CACHE_MS = 3_600_000;
export const SSO_COOKIE = 'wizmoni_sso';

export class SsoError extends Error {
  constructor(readonly key: string) {
    super(key);
    this.name = 'SsoError';
  }
}

export async function ssoSettings(): Promise<SsoSettings> {
  try {
    const row = await prisma.setting.findUnique({ where: { key: KEY } });
    return ssoSettingsSchema.parse(row?.value ?? {});
  } catch {
    return ssoSettingsSchema.parse({});
  }
}

export async function saveSsoSettings(input: SsoInput): Promise<SsoSettings> {
  const current = await ssoSettings();
  const next: SsoSettings = {
    enabled: input.enabled,
    provider: input.provider,
    issuer: normalizeIssuer(input.provider, input.issuer),
    clientId: input.clientId,
    clientSecret: input.clientSecret.trim() ? encryptSecret(input.clientSecret.trim()) : current.clientSecret,
    domains: parseDomains(input.domains) ?? [],
    autoCreate: input.autoCreate,
    defaultRole: input.defaultRole,
    roleClaim: input.roleClaim,
    roleMap: parseRoleMap(input.roleMap) ?? [],
    syncRoles: input.syncRoles,
    passwordLogin: input.passwordLogin,
    label: input.label,
  };
  if (next.enabled && !next.clientSecret) throw new SsoError('sso.error.clientSecret');
  await prisma.setting.upsert({ where: { key: KEY }, create: { key: KEY, value: next as object }, update: { value: next as object } });
  return next;
}

export interface SsoView {
  enabled: boolean;
  provider: SsoSettings['provider'];
  issuer: string;
  clientId: string;
  hasSecret: boolean;
  domains: string;
  autoCreate: boolean;
  defaultRole: SsoSettings['defaultRole'];
  roleClaim: string;
  roleMap: string;
  syncRoles: boolean;
  passwordLogin: SsoSettings['passwordLogin'];
  label: string;
}

export async function ssoView(): Promise<SsoView> {
  const settings = await ssoSettings();
  return {
    enabled: settings.enabled,
    provider: settings.provider,
    issuer: settings.provider === 'oidc' ? settings.issuer : '',
    clientId: settings.clientId,
    hasSecret: Boolean(settings.clientSecret),
    domains: settings.domains.join(', '),
    autoCreate: settings.autoCreate,
    defaultRole: settings.defaultRole,
    roleClaim: settings.roleClaim,
    roleMap: roleMapText(settings.roleMap),
    syncRoles: settings.syncRoles,
    passwordLogin: settings.passwordLogin,
    label: settings.label,
  };
}

export interface SsoLogin {
  enabled: boolean;
  provider: SsoSettings['provider'];
  label: string;
  passwordLogin: SsoSettings['passwordLogin'];
}

export async function ssoLogin(): Promise<SsoLogin> {
  const settings = await ssoSettings();
  const ready = settings.enabled && Boolean(settings.clientId) && Boolean(settings.clientSecret);
  return { enabled: ready, provider: settings.provider, label: settings.label, passwordLogin: settings.passwordLogin };
}

export function redirectUri(origin: string): string {
  return publicUrl('/api/auth/sso/callback') ?? `${origin}${BASE_PATH}/api/auth/sso/callback`;
}

export function loginUrl(origin: string, error?: string): string {
  const base = publicUrl('/login') ?? `${origin}${BASE_PATH}/login`;
  return error ? `${base}?error=${encodeURIComponent(error)}` : base;
}

export function homeUrl(origin: string): string {
  return publicUrl('/') ?? `${origin}${BASE_PATH}/`;
}

export function returnUrl(origin: string, path: string | null): string {
  const safe = safeReturnPath(path);
  if (!safe || safe === '/') return homeUrl(origin);
  return publicUrl(safe) ?? `${origin}${BASE_PATH}${safe}`;
}

interface Discovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
}

const discoveries = new Map<string, { value: Discovery; at: number }>();
const keySets = new Map<string, { keys: (JsonWebKey & { kid?: string; alg?: string; use?: string })[]; at: number }>();

export function forgetSsoCache(): void {
  discoveries.clear();
  keySets.clear();
}

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new SsoError('sso.error.provider');
  return (await response.json()) as T;
}

export async function discover(issuer: string, now = Date.now()): Promise<Discovery> {
  const cached = discoveries.get(issuer);
  if (cached && now - cached.at < CACHE_MS) return cached.value;
  const value = await getJson<Discovery>(`${issuer}/.well-known/openid-configuration`);
  if (!value.authorization_endpoint || !value.token_endpoint || !value.jwks_uri) throw new SsoError('sso.error.provider');
  if (!/^https:\/\//i.test(value.authorization_endpoint) || !/^https:\/\//i.test(value.token_endpoint) || !/^https:\/\//i.test(value.jwks_uri)) throw new SsoError('sso.error.provider');
  discoveries.set(issuer, { value, at: now });
  return value;
}

async function signingKey(jwksUri: string, kid: string | undefined, now: number): Promise<{ key: KeyObject; jwk: JsonWebKey & { alg?: string } }> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let cached = keySets.get(jwksUri);
    if (!cached || now - cached.at >= CACHE_MS || attempt === 1) {
      const body = await getJson<{ keys?: (JsonWebKey & { kid?: string })[] }>(jwksUri);
      cached = { keys: body.keys ?? [], at: now };
      keySets.set(jwksUri, cached);
    }
    const jwk = cached.keys.find((item) => (kid ? item.kid === kid : true) && item.use !== 'enc');
    if (jwk) return { key: createPublicKey({ key: jwk, format: 'jwk' }), jwk };
  }
  throw new SsoError('sso.error.signature');
}

function decodePart(part: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>;
}

export async function verifyIdToken(token: string, settings: Pick<SsoSettings, 'issuer' | 'clientId'>, nonce: string, jwksUri: string, now = Date.now()): Promise<IdClaims> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new SsoError('sso.error.token');
  let header: Record<string, unknown>;
  let claims: IdClaims;
  try {
    header = decodePart(parts[0]);
    claims = decodePart(parts[1]) as IdClaims;
  } catch {
    throw new SsoError('sso.error.token');
  }
  const alg = header.alg;
  if (alg !== 'RS256' && alg !== 'ES256') throw new SsoError('sso.error.algorithm');
  const { key } = await signingKey(jwksUri, typeof header.kid === 'string' ? header.kid : undefined, now);
  const data = Buffer.from(`${parts[0]}.${parts[1]}`);
  const signature = Buffer.from(parts[2], 'base64url');
  const valid = alg === 'RS256' ? verify('RSA-SHA256', data, key, signature) : verify('sha256', data, { key, dsaEncoding: 'ieee-p1363' }, signature);
  if (!valid) throw new SsoError('sso.error.signature');
  const problem = claimsProblem(claims, { issuer: settings.issuer, clientId: settings.clientId, nonce, now });
  if (problem) throw new SsoError(problem);
  return claims;
}

interface Flow {
  state: string;
  nonce: string;
  verifier: string;
  at: number;
  next?: string;
}

function seal(flow: Flow): string {
  const body = Buffer.from(JSON.stringify(flow)).toString('base64url');
  const mac = createHmac('sha256', serverSecret()).update(`sso.${body}`).digest('base64url');
  return `${body}.${mac}`;
}

function unseal(value: string | undefined, now: number): Flow | null {
  if (!value) return null;
  const [body, mac] = value.split('.');
  if (!body || !mac) return null;
  const expected = createHmac('sha256', serverSecret()).update(`sso.${body}`).digest('base64url');
  const left = Buffer.from(mac);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return null;
  try {
    const flow = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Flow;
    if (typeof flow.at !== 'number' || now - flow.at > FLOW_MS || now < flow.at - 60_000) return null;
    return flow;
  } catch {
    return null;
  }
}

function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function beginSso(origin: string, now = Date.now(), next: string | null = null): Promise<{ url: string; flow: string }> {
  const settings = await ssoSettings();
  if (!settings.enabled || !settings.clientId || !settings.clientSecret) throw new SsoError('sso.error.disabled');
  const discovery = await discover(settings.issuer, now);
  const back = safeReturnPath(next);
  const flow: Flow = { state: randomBytes(24).toString('base64url'), nonce: randomBytes(24).toString('base64url'), verifier: randomBytes(48).toString('base64url'), at: now, ...(back ? { next: back } : {}) };
  const challenge = createHash('sha256').update(flow.verifier).digest('base64url');
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: settings.clientId,
    redirect_uri: redirectUri(origin),
    scope: settings.roleClaim && settings.provider === 'oidc' ? 'openid email profile groups' : 'openid email profile',
    state: flow.state,
    nonce: flow.nonce,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  });
  if (settings.provider === 'google') {
    query.set('prompt', 'select_account');
    if (settings.domains.length === 1) query.set('hd', settings.domains[0]);
  }
  return { url: `${discovery.authorization_endpoint}?${query.toString()}`, flow: seal(flow) };
}

async function exchange(discovery: Discovery, settings: SsoSettings, code: string, verifier: string, origin: string): Promise<string> {
  const secret = decryptSecret(settings.clientSecret);
  if (!secret) throw new SsoError('sso.error.clientSecret');
  const response = await fetch(discovery.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri(origin), client_id: settings.clientId, client_secret: secret, code_verifier: verifier }).toString(),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await response.json().catch(() => ({}))) as { id_token?: string };
  if (!response.ok || !body.id_token) throw new SsoError('sso.error.exchange');
  return body.id_token;
}

async function unusablePassword(): Promise<string> {
  return `sso$${randomBytes(32).toString('base64url')}`;
}

async function provision(claims: IdClaims, settings: SsoSettings, now: number): Promise<{ user: User; created: boolean }> {
  const email = String(claims.email).trim().toLowerCase();
  const externalId = `${String(claims.iss)}|${String(claims.sub)}`;
  const name = typeof claims.name === 'string' && claims.name.trim() ? claims.name.trim().slice(0, 80) : email.split('@')[0];
  const linked = await prisma.user.findUnique({ where: { externalId } });
  const existing = linked ?? (await prisma.user.findUnique({ where: { email } }));
  if (existing) {
    if (existing.disabled) throw new SsoError('sso.error.disabledUser');
    if (existing.externalId && existing.externalId !== externalId) throw new SsoError('sso.error.linked');
    const role = syncedRole(existing.role, claims, settings);
    const user = await prisma.user.update({ where: { id: existing.id }, data: { externalId, ...(role !== existing.role ? { role } : {}) } });
    if (role !== existing.role) await audit('user.role', { email, from: existing.role, to: role, via: 'sso' }, { userId: existing.id });
    return { user, created: false };
  }
  const invitations = await prisma.invitation.findMany({ where: { email, acceptedAt: null, revokedAt: null }, orderBy: { createdAt: 'desc' } });
  const invitation = invitations.find((item) => invitationState(item, now) === 'pending');
  if (invitation) {
    const user = await prisma.$transaction(async (tx) => {
      const claimed = await tx.invitation.updateMany({ where: { id: invitation.id, acceptedAt: null, revokedAt: null }, data: { acceptedAt: new Date(now) } });
      if (claimed.count === 0) throw new SsoError('sso.error.notInvited');
      const created = await tx.user.create({ data: { email, name, passwordHash: await unusablePassword(), role: invitation.role, allProjects: invitation.allProjects, externalId } });
      await enterInvited(tx, invitation, created.id);
      await tx.invitation.update({ where: { id: invitation.id }, data: { userId: created.id } });
      return created;
    });
    return { user, created: true };
  }
  if (!settings.autoCreate || !settings.domains.length) throw new SsoError('sso.error.notInvited');
  const user = await prisma.user.create({ data: { email, name, passwordHash: await unusablePassword(), role: signInRole(claims, settings), externalId } });
  return { user, created: true };
}

export async function finishSso(input: { code: string | null; state: string | null; error: string | null; cookie: string | undefined; origin: string; userAgent?: string }, now = Date.now()): Promise<{ email: string; created: boolean; next: string | null }> {
  if (input.error) throw new SsoError(input.error === 'access_denied' ? 'sso.error.denied' : 'sso.error.provider');
  const flow = unseal(input.cookie, now);
  if (!flow || !input.state || !sameText(flow.state, input.state)) throw new SsoError('sso.error.state');
  if (!input.code) throw new SsoError('sso.error.exchange');
  const settings = await ssoSettings();
  if (!settings.enabled || !settings.clientId || !settings.clientSecret) throw new SsoError('sso.error.disabled');
  const discovery = await discover(settings.issuer, now);
  const token = await exchange(discovery, settings, input.code, flow.verifier, input.origin);
  const claims = await verifyIdToken(token, settings, flow.nonce, discovery.jwks_uri, now);
  const problem = identityProblem(claims, settings);
  if (problem) throw new SsoError(problem);
  const { user, created } = await provision(claims, settings, now);
  await createSession(user.id, input.userAgent);
  await audit('auth.sso_signed_in', { email: user.email, provider: settings.provider, created, role: user.role }, { userId: user.id });
  return { email: user.email, created, next: safeReturnPath(flow.next) };
}

export async function testSso(settings: Pick<SsoSettings, 'issuer'>, now = Date.now()): Promise<{ authorization: string; token: string; keys: number }> {
  forgetSsoCache();
  const discovery = await discover(settings.issuer, now);
  const body = await getJson<{ keys?: unknown[] }>(discovery.jwks_uri);
  return { authorization: discovery.authorization_endpoint, token: discovery.token_endpoint, keys: (body.keys ?? []).length };
}
