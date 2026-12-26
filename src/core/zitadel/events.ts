import type { Severity } from '../rules/types';

export const EVENT_GROUPS = ['loginOk', 'loginFailed', 'mfaFailed', 'locked', 'users', 'credentials', 'roles', 'policy', 'impersonation', 'sessions', 'other'] as const;
export type EventGroup = (typeof EVENT_GROUPS)[number];

const PATTERNS: readonly [EventGroup, RegExp][] = [
  ['loginFailed', /^user\.human\.(password|passwordless\.token|externallogin)\.check\.failed$/],
  ['loginOk', /^user\.human\.(password|passwordless\.token|externallogin)\.check\.succeeded$|^session\.(webAuthN|intent)\.checked$/],
  ['mfaFailed', /^user\.human\.(mfa\.(otp(\.(sms|email))?|u2f\.token|recoverycode)\.check\.(failed|reused)|passwordless\.initialization\.code\.check\.failed)$/],
  ['locked', /^user\.locked$/],
  ['impersonation', /^user\.impersonated$/],
  ['credentials', /^user\.(pat|machine\.key|machine\.secret)\.|^user\.human\.password\.changed$|^user\.human\.(mfa|passwordless)\..*\.(added|removed)$/],
  ['users', /^user\.(removed|unlocked|deactivated|reactivated|human\.(added|selfregistered)|machine\.added|username\.changed)$/],
  ['roles', /^(instance|org|project|project\.grant)\.member\.|^user\.grant\.|^project\.role\./],
  ['policy', /^(instance|org)\.(policy|idp|smtp|sms|domain|trusted_domain|features?)\.|^instance\.(idp|smtp|sms)|^(quota|limits|restrictions|feature)\./],
  ['sessions', /^(session|oidc_session|saml_session)\./],
];

export function groupOfEvent(type: string): EventGroup {
  for (const [group, pattern] of PATTERNS) if (pattern.test(type)) return group;
  return 'other';
}

export const SECURITY_EVENTS: readonly { type: string; severity: Severity }[] = [
  { type: 'user.human.password.check.failed', severity: 'INFO' },
  { type: 'user.human.mfa.otp.check.failed', severity: 'WARN' },
  { type: 'user.human.mfa.otp.check.reused', severity: 'WARN' },
  { type: 'user.human.mfa.otp.sms.check.failed', severity: 'WARN' },
  { type: 'user.human.mfa.otp.email.check.failed', severity: 'WARN' },
  { type: 'user.human.mfa.u2f.token.check.failed', severity: 'WARN' },
  { type: 'user.human.mfa.recoverycode.check.failed', severity: 'WARN' },
  { type: 'user.human.passwordless.token.check.failed', severity: 'WARN' },
  { type: 'user.locked', severity: 'WARN' },
  { type: 'user.unlocked', severity: 'INFO' },
  { type: 'user.deactivated', severity: 'INFO' },
  { type: 'user.reactivated', severity: 'INFO' },
  { type: 'user.removed', severity: 'WARN' },
  { type: 'user.impersonated', severity: 'WARN' },
  { type: 'user.pat.added', severity: 'WARN' },
  { type: 'user.machine.key.added', severity: 'WARN' },
  { type: 'user.machine.secret.set', severity: 'WARN' },
  { type: 'instance.member.added', severity: 'CRIT' },
  { type: 'instance.member.changed', severity: 'CRIT' },
  { type: 'instance.member.removed', severity: 'WARN' },
  { type: 'org.member.added', severity: 'WARN' },
  { type: 'org.member.changed', severity: 'WARN' },
  { type: 'org.member.removed', severity: 'INFO' },
  { type: 'instance.policy.security.set', severity: 'WARN' },
];

export const AUDIT_EVENTS: readonly string[] = SECURITY_EVENTS.filter((item) => !/\.check\./.test(item.type)).map((item) => item.type);
export const LOGIN_EVENTS: readonly string[] = [
  'user.human.password.check.succeeded',
  'user.human.password.check.failed',
  'user.human.externallogin.check.succeeded',
  'user.human.passwordless.token.check.succeeded',
  'user.human.passwordless.token.check.failed',
  'user.human.mfa.otp.check.succeeded',
  'user.human.mfa.otp.check.failed',
  'user.human.mfa.otp.sms.check.failed',
  'user.human.mfa.otp.email.check.failed',
  'user.human.mfa.u2f.token.check.failed',
  'user.human.mfa.recoverycode.check.failed',
  'session.intent.checked',
  'session.webAuthN.checked',
  'user.locked',
];

export function severityOfEvent(type: string): Severity {
  return SECURITY_EVENTS.find((item) => item.type === type)?.severity ?? 'INFO';
}

export interface ZitadelEvent {
  at: number;
  type: string;
  label: string;
  aggregateType: string;
  aggregateId: string;
  owner: string;
  editorId: string;
  editorName: string;
  sequence: number;
  payload: Record<string, unknown> | null;
}

interface RawEvent {
  editor?: { userId?: string; displayName?: string; service?: string };
  aggregate?: { id?: string; type?: { type?: string } | string; resourceOwner?: string };
  sequence?: string | number;
  creationDate?: string;
  payload?: Record<string, unknown>;
  type?: { type?: string; localized?: { localizedMessage?: string } } | string;
}

const HIDDEN = /password|secret|hash|token|code|key|crypto|verifier|signature|cipher/i;
export const MASKED_VALUE = '•••';

export function maskPayload(value: unknown, depth = 0): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (depth > 6) return MASKED_VALUE;
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => maskPayload(item, depth + 1));
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, HIDDEN.test(key) && item !== null && item !== false && item !== '' ? MASKED_VALUE : maskPayload(item, depth + 1)]));
}

export function parseEvents(rows: unknown): ZitadelEvent[] {
  if (!Array.isArray(rows)) return [];
  return (rows as RawEvent[]).flatMap((row) => {
    const type = typeof row.type === 'string' ? row.type : (row.type?.type ?? '');
    const at = Date.parse(row.creationDate ?? '');
    if (!type || !Number.isFinite(at)) return [];
    const aggregateType = typeof row.aggregate?.type === 'string' ? row.aggregate.type : (row.aggregate?.type?.type ?? '');
    return [
      {
        at,
        type,
        label: typeof row.type === 'object' ? (row.type.localized?.localizedMessage ?? '') : '',
        aggregateType: aggregateType || type.split('.')[0],
        aggregateId: row.aggregate?.id ?? '',
        owner: row.aggregate?.resourceOwner ?? '',
        editorId: row.editor?.userId ?? '',
        editorName: row.editor?.displayName || row.editor?.service || '',
        sequence: Number(row.sequence ?? 0),
        payload: row.payload && typeof row.payload === 'object' ? (maskPayload(row.payload) as Record<string, unknown>) : null,
      },
    ];
  });
}

export function eventIp(event: Pick<ZitadelEvent, 'payload'>): string {
  const payload = event.payload as { ip?: unknown; remoteIP?: unknown; browserInfo?: { remoteIP?: unknown }; user_agent?: { ip?: unknown }; userAgent?: { ip?: unknown } } | null;
  const value = payload?.ip ?? payload?.remoteIP ?? payload?.browserInfo?.remoteIP ?? payload?.user_agent?.ip ?? payload?.userAgent?.ip;
  return typeof value === 'string' ? value : '';
}

export type EventCounts = Partial<Record<EventGroup, number>>;

export function countEvents(events: readonly ZitadelEvent[]): EventCounts {
  const counts: EventCounts = {};
  for (const event of events) {
    const group = groupOfEvent(event.type);
    counts[group] = (counts[group] ?? 0) + 1;
  }
  return counts;
}
