import type { PortRisk } from './ports';
import type { SecuritySettings } from './settings';

export const SECURITY_KINDS = ['open-port', 'sa-key', 'user-credential', 'client-cert', 'ca-cert', 'token', 'ingest-token', 'secret-age'] as const;
export type SecurityKind = (typeof SECURITY_KINDS)[number];

export const SECURITY_STATES = ['exposed', 'expired', 'expiring', 'rotation', 'personal', 'ok'] as const;
export type SecurityState = (typeof SECURITY_STATES)[number];

export type SecuritySeverity = 'CRIT' | 'WARN' | 'OK';

export const SECURITY_RULES = ['security.exposure', 'security.expiry', 'security.rotation', 'security.personalCredential'] as const;

const DAY = 86_400_000;

export function isSecurityKind(value: string): value is SecurityKind {
  return (SECURITY_KINDS as readonly string[]).includes(value);
}

export interface ItemFacts {
  kind: SecurityKind;
  expiresAt: number | null;
  changedAt: number | null;
  risk?: PortRisk | null;
  disabled?: boolean;
  limitDays?: number | null;
}

export interface ItemState {
  state: SecurityState;
  severity: SecuritySeverity;
  daysLeft: number | null;
  ageDays: number | null;
  limitDays: number | null;
}

export function rotationLimit(kind: SecurityKind, settings: Pick<SecuritySettings, 'keyRotationDays' | 'secretRotationDays'>): number | null {
  if (kind === 'sa-key' || kind === 'ingest-token') return settings.keyRotationDays;
  if (kind === 'secret-age') return settings.secretRotationDays;
  return null;
}

export function stateOf(facts: ItemFacts, settings: Pick<SecuritySettings, 'keyRotationDays' | 'secretRotationDays' | 'warnDays' | 'critDays'>, now: number): ItemState {
  const daysLeft = facts.expiresAt === null ? null : Math.floor((facts.expiresAt - now) / DAY);
  const ageDays = facts.changedAt === null ? null : Math.max(0, Math.floor((now - facts.changedAt) / DAY));
  const limitDays = facts.limitDays === undefined ? rotationLimit(facts.kind, settings) : facts.limitDays;
  const base = { daysLeft, ageDays, limitDays };
  if (facts.kind === 'open-port') return { ...base, state: 'exposed', severity: facts.risk === 'critical' ? 'CRIT' : 'WARN' };
  if (facts.disabled) return { ...base, state: 'expired', severity: 'CRIT' };
  if (facts.expiresAt !== null) {
    if (facts.expiresAt <= now) return { ...base, state: 'expired', severity: 'CRIT' };
    const left = (facts.expiresAt - now) / DAY;
    if (left <= settings.critDays) return { ...base, state: 'expiring', severity: 'CRIT' };
    if (left <= settings.warnDays) return { ...base, state: 'expiring', severity: 'WARN' };
  }
  if (facts.kind === 'user-credential') return { ...base, state: 'personal', severity: 'WARN' };
  if (limitDays !== null && ageDays !== null && ageDays >= limitDays) return { ...base, state: 'rotation', severity: 'WARN' };
  return { ...base, state: 'ok', severity: 'OK' };
}

export function isAccepted(item: { acceptedAt: number | null; acceptedUntil: number | null }, now: number): boolean {
  return item.acceptedAt !== null && (item.acceptedUntil === null || item.acceptedUntil > now);
}

export interface SecurityHitInput {
  key: string;
  kind: SecurityKind;
  name: string;
  account: string;
  detail: Record<string, unknown>;
  expiresAt: number | null;
  changedAt: number | null;
  acceptedAt: number | null;
  acceptedUntil: number | null;
}

export interface SecurityHit {
  ruleKey: (typeof SECURITY_RULES)[number];
  subject: string;
  severity: 'CRIT' | 'WARN';
  params: Record<string, string | number>;
  evidence: Record<string, unknown>;
}

export function ownLimit(detail: Record<string, unknown>): number | null | undefined {
  if (!('limitDays' in detail)) return undefined;
  return typeof detail.limitDays === 'number' ? detail.limitDays : null;
}

function isoDay(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}

export function securityHits(items: SecurityHitInput[], settings: SecuritySettings, now: number): SecurityHit[] {
  const hits: SecurityHit[] = [];
  for (const item of items) {
    if (isAccepted(item, now)) continue;
    const facts: ItemFacts = { kind: item.kind, expiresAt: item.expiresAt, changedAt: item.changedAt, risk: (item.detail.risk as PortRisk | undefined) ?? null, disabled: item.detail.disabled === true, limitDays: ownLimit(item.detail) };
    const state = stateOf(facts, settings, now);
    if (state.severity === 'OK') continue;
    const evidence = { kind: item.kind, account: item.account, ...item.detail, expiresAt: item.expiresAt ? new Date(item.expiresAt).toISOString() : null, changedAt: item.changedAt ? new Date(item.changedAt).toISOString() : null };
    if (state.state === 'exposed') {
      const ports = Array.isArray(item.detail.ports) ? (item.detail.ports as { from: number; to: number }[]).map((port) => (port.from === port.to ? String(port.from) : `${port.from}-${port.to}`)) : [];
      hits.push({ ruleKey: 'security.exposure', subject: item.key, severity: state.severity, params: { name: item.name, account: item.account, rule: String(item.detail.rule ?? ''), cloud: String(item.detail.cloud ?? 'gcp'), reference: String(item.detail.reference ?? ''), ports: item.detail.allPorts ? '0-65535' : ports.join(', '), count: ports.length }, evidence });
    } else if (state.state === 'expired' || state.state === 'expiring') {
      hits.push({ ruleKey: 'security.expiry', subject: item.key, severity: state.severity, params: { name: item.name, account: item.account, date: item.expiresAt ? isoDay(item.expiresAt) : '—', days: Math.max(0, state.daysLeft ?? 0) }, evidence });
    } else if (state.state === 'rotation') {
      hits.push({ ruleKey: 'security.rotation', subject: item.key, severity: 'WARN', params: { name: item.name, account: item.account, age: state.ageDays ?? 0, limit: state.limitDays ?? 0 }, evidence });
    } else if (state.state === 'personal') {
      hits.push({ ruleKey: 'security.personalCredential', subject: item.key, severity: 'WARN', params: { name: item.name, account: item.account }, evidence });
    }
  }
  return hits;
}

function decodeSegment(segment: string): unknown {
  const base = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base + '='.repeat((4 - (base.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}

export interface JwtClaims {
  exp: number | null;
  iat: number | null;
  sub: string | null;
  iss: string | null;
  name: string | null;
}

export function jwtClaims(token: string): JwtClaims | null {
  const parts = token.trim().split('.');
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const payload = decodeSegment(parts[1]) as Record<string, unknown>;
    if (!payload || typeof payload !== 'object') return null;
    const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
    const text = (value: unknown) => (typeof value === 'string' ? value : null);
    return { exp: number(payload.exp), iat: number(payload.iat), sub: text(payload.sub), iss: text(payload.iss), name: text(payload.name) };
  } catch {
    return null;
  }
}

export function credsJwt(creds: string): string | null {
  const match = /-----BEGIN NATS USER JWT-----\s*([A-Za-z0-9_\-.=]+)\s*-+END NATS USER JWT-+/.exec(creds);
  return match ? match[1] : null;
}

export function bearerOf(value: string): string {
  return value.trim().replace(/^bearer\s+/i, '');
}

export function maskKeyId(id: string): string {
  return id.length > 10 ? `${id.slice(0, 8)}…` : id;
}
