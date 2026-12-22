import { z } from 'zod';
import type { Role } from './roles';

export const SSO_PROVIDERS = ['google', 'oidc'] as const;
export type SsoProvider = (typeof SSO_PROVIDERS)[number];
export const SSO_ROLES = ['VIEWER', 'DEVELOPER', 'ADMIN'] as const;
export type SsoRole = (typeof SSO_ROLES)[number];
export const PASSWORD_MODES = ['all', 'owner'] as const;
export type PasswordMode = (typeof PASSWORD_MODES)[number];
export const GOOGLE_ISSUER = 'https://accounts.google.com';

const RANK: Record<SsoRole, number> = { VIEWER: 0, DEVELOPER: 1, ADMIN: 2 };

const LEGACY_ROLES: Record<string, SsoRole> = { OPERATOR: 'DEVELOPER' };

export function ssoRoleOf(value: string): SsoRole | null {
  const upper = value.trim().toUpperCase();
  const role = LEGACY_ROLES[upper] ?? upper;
  return (SSO_ROLES as readonly string[]).includes(role) ? (role as SsoRole) : null;
}

const ssoRole = z.preprocess((value) => (typeof value === 'string' ? (ssoRoleOf(value) ?? value) : value), z.enum(SSO_ROLES));

export const roleMapEntrySchema = z.object({ value: z.string().min(1).max(200), role: ssoRole });
export type RoleMapEntry = z.infer<typeof roleMapEntrySchema>;

export const ssoSettingsSchema = z.object({
  enabled: z.boolean().default(false),
  provider: z.enum(SSO_PROVIDERS).default('google'),
  issuer: z.string().default(GOOGLE_ISSUER),
  clientId: z.string().default(''),
  clientSecret: z.string().nullable().default(null),
  domains: z.array(z.string()).default([]),
  autoCreate: z.boolean().default(false),
  defaultRole: ssoRole.default('VIEWER'),
  roleClaim: z.string().default(''),
  roleMap: z.array(roleMapEntrySchema).default([]),
  syncRoles: z.boolean().default(false),
  passwordLogin: z.enum(PASSWORD_MODES).default('all'),
  label: z.string().default(''),
});
export type SsoSettings = z.infer<typeof ssoSettingsSchema>;

const DOMAIN = /^(?=.{3,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export function parseDomains(text: string): string[] | null {
  const parts = text
    .split(/[\s,;]+/)
    .map((part) => part.trim().toLowerCase().replace(/^@/, ''))
    .filter(Boolean);
  if (parts.some((part) => !DOMAIN.test(part))) return null;
  return [...new Set(parts)].slice(0, 20);
}

export function parseRoleMap(text: string): RoleMapEntry[] | null {
  const out: RoleMapEntry[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const index = line.lastIndexOf('=');
    if (index <= 0) return null;
    const value = line.slice(0, index).trim();
    const role = ssoRoleOf(line.slice(index + 1));
    if (!value || value.length > 200 || !role) return null;
    out.push({ value, role });
  }
  return out.slice(0, 50);
}

export function roleMapText(entries: RoleMapEntry[]): string {
  return entries.map((entry) => `${entry.value}=${entry.role}`).join('\n');
}

export const ssoInputSchema = z
  .object({
    enabled: z.boolean(),
    provider: z.enum(SSO_PROVIDERS),
    issuer: z.string().trim().max(300).default(''),
    clientId: z.string().trim().min(1, 'sso.error.clientId').max(300, 'sso.error.clientId'),
    clientSecret: z.string().max(1000).default(''),
    domains: z.string().max(2000).default(''),
    autoCreate: z.boolean(),
    defaultRole: ssoRole,
    roleClaim: z.string().trim().max(100).regex(/^[A-Za-z0-9_.:/-]*$/, 'sso.error.roleClaim').default(''),
    roleMap: z.string().max(8000).default(''),
    syncRoles: z.boolean(),
    passwordLogin: z.enum(PASSWORD_MODES),
    label: z.string().trim().max(60, 'sso.error.label').default(''),
  })
  .superRefine((value, context) => {
    if (value.provider === 'oidc' && !/^https:\/\/[^\s/]+(\/[^\s]*)?$/i.test(value.issuer)) context.addIssue({ code: 'custom', path: ['issuer'], message: 'sso.error.issuer' });
    if (parseDomains(value.domains) === null) context.addIssue({ code: 'custom', path: ['domains'], message: 'sso.error.domains' });
    if (parseRoleMap(value.roleMap) === null) context.addIssue({ code: 'custom', path: ['roleMap'], message: 'sso.error.roleMap' });
    if (value.autoCreate && !(parseDomains(value.domains) ?? []).length) context.addIssue({ code: 'custom', path: ['domains'], message: 'sso.error.autoCreateDomains' });
  });
export type SsoInput = z.infer<typeof ssoInputSchema>;

export function normalizeIssuer(provider: SsoProvider, issuer: string): string {
  if (provider === 'google') return GOOGLE_ISSUER;
  return issuer.trim().replace(/\/+$/, '');
}

function adminWays(settings: Pick<SsoSettings, 'defaultRole' | 'roleMap'>): string[] {
  return [...(settings.defaultRole === 'ADMIN' ? ['default'] : []), ...settings.roleMap.flatMap((entry) => (entry.role === 'ADMIN' ? [`map:${entry.value}`] : []))];
}

export function ssoNeedsOwner(current: Pick<SsoSettings, 'issuer' | 'defaultRole' | 'roleMap'>, input: Pick<SsoInput, 'provider' | 'issuer' | 'defaultRole' | 'roleMap'>): 'sso.error.ownerProvider' | 'sso.error.ownerAdmin' | null {
  const issuer = normalizeIssuer(input.provider, input.issuer);
  if (issuer !== GOOGLE_ISSUER && issuer !== current.issuer) return 'sso.error.ownerProvider';
  const known = new Set(adminWays(current));
  const wanted = adminWays({ defaultRole: input.defaultRole, roleMap: parseRoleMap(input.roleMap) ?? [] });
  return wanted.some((way) => !known.has(way)) ? 'sso.error.ownerAdmin' : null;
}

export interface IdClaims {
  iss?: unknown;
  aud?: unknown;
  azp?: unknown;
  sub?: unknown;
  email?: unknown;
  email_verified?: unknown;
  hd?: unknown;
  exp?: unknown;
  iat?: unknown;
  nonce?: unknown;
  name?: unknown;
  [claim: string]: unknown;
}

export type ClaimProblem = 'sso.error.issuer' | 'sso.error.audience' | 'sso.error.expired' | 'sso.error.nonce' | 'sso.error.subject';

export function claimsProblem(claims: IdClaims, expect: { issuer: string; clientId: string; nonce: string; now: number; skewSec?: number }): ClaimProblem | null {
  const skew = (expect.skewSec ?? 120) * 1000;
  const issuers = expect.issuer === GOOGLE_ISSUER ? [GOOGLE_ISSUER, 'accounts.google.com'] : [expect.issuer, `${expect.issuer}/`];
  if (typeof claims.iss !== 'string' || !issuers.includes(claims.iss)) return 'sso.error.issuer';
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!audiences.includes(expect.clientId)) return 'sso.error.audience';
  if (audiences.length > 1 && claims.azp !== expect.clientId) return 'sso.error.audience';
  if (typeof claims.exp !== 'number' || claims.exp * 1000 <= expect.now - skew) return 'sso.error.expired';
  if (typeof claims.iat === 'number' && claims.iat * 1000 > expect.now + skew) return 'sso.error.expired';
  if (claims.nonce !== expect.nonce) return 'sso.error.nonce';
  if (typeof claims.sub !== 'string' || !claims.sub) return 'sso.error.subject';
  return null;
}

export function emailDomain(email: string): string {
  const index = email.lastIndexOf('@');
  return index >= 0 ? email.slice(index + 1).toLowerCase() : '';
}

export type IdentityProblem = 'sso.error.email' | 'sso.error.unverified' | 'sso.error.domain';

export function identityProblem(claims: IdClaims, settings: Pick<SsoSettings, 'provider' | 'domains'>): IdentityProblem | null {
  if (typeof claims.email !== 'string' || !claims.email.includes('@')) return 'sso.error.email';
  if (claims.email_verified !== true && claims.email_verified !== 'true') return 'sso.error.unverified';
  if (!settings.domains.length) return null;
  const domain = emailDomain(claims.email);
  if (!settings.domains.includes(domain)) return 'sso.error.domain';
  if (settings.provider === 'google' && (typeof claims.hd !== 'string' || !settings.domains.includes(claims.hd.toLowerCase()))) return 'sso.error.domain';
  return null;
}

export function roleFromClaims(claims: IdClaims, settings: Pick<SsoSettings, 'roleClaim' | 'roleMap'>): SsoRole | null {
  if (!settings.roleClaim || !settings.roleMap.length) return null;
  const raw = settings.roleClaim.split('.').reduce<unknown>((value, part) => (value && typeof value === 'object' ? (value as Record<string, unknown>)[part] : undefined), claims);
  const values = (Array.isArray(raw) ? raw : [raw]).filter((value): value is string => typeof value === 'string');
  let best: SsoRole | null = null;
  for (const entry of settings.roleMap) {
    if (!values.includes(entry.value)) continue;
    if (!best || RANK[entry.role] > RANK[best]) best = entry.role;
  }
  return best;
}

export function signInRole(claims: IdClaims, settings: Pick<SsoSettings, 'roleClaim' | 'roleMap' | 'defaultRole'>): SsoRole {
  return roleFromClaims(claims, settings) ?? settings.defaultRole;
}

export function syncedRole(current: Role, claims: IdClaims, settings: Pick<SsoSettings, 'roleClaim' | 'roleMap' | 'defaultRole' | 'syncRoles'>): Role {
  if (current === 'OWNER' || !settings.syncRoles || !settings.roleClaim) return current;
  return signInRole(claims, settings);
}

export function passwordAllowed(settings: Pick<SsoSettings, 'enabled' | 'passwordLogin'>, role: Role): boolean {
  return !settings.enabled || settings.passwordLogin === 'all' || role === 'OWNER';
}

export const SSO_ERROR = /^(sso|auth)\.error\.[a-zA-Z]+$/;
