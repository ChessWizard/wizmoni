import { arnName } from '../aws/places';

/** One change somebody made in a cloud account, as that cloud's audit trail tells it. */
export interface CloudChange {
  id: string;
  at: number;
  who: string;
  what: string;
  target: string;
  from: string;
  ok: boolean | null;
  detail: string;
}

export interface TrailEvent {
  EventId?: string;
  EventName?: string;
  EventTime?: number;
  EventSource?: string;
  ReadOnly?: string;
  Username?: string;
  Resources?: { ResourceType?: string; ResourceName?: string }[];
  CloudTrailEvent?: string;
}

interface TrailRecord {
  userIdentity?: { type?: string; arn?: string; userName?: string; invokedBy?: string };
  sourceIPAddress?: string;
  errorCode?: string;
  errorMessage?: string;
}

function trailRecord(event: TrailEvent): TrailRecord {
  try {
    return JSON.parse(event.CloudTrailEvent ?? '{}') as TrailRecord;
  } catch {
    return {};
  }
}

const ASSUMED = ':assumed-role/';

export function trailChange(event: TrailEvent): CloudChange {
  const { userIdentity: user, sourceIPAddress, errorCode, errorMessage } = trailRecord(event);
  const arn = user?.arn ?? '';
  const who = arn.includes(ASSUMED) ? arn.slice(arn.indexOf(ASSUMED) + ASSUMED.length) : user?.type === 'Root' ? 'root' : arn ? arnName(arn) : (user?.userName ?? event.Username ?? user?.invokedBy ?? '');
  return {
    id: event.EventId ?? '',
    at: Math.round((event.EventTime ?? 0) * 1000),
    who,
    what: [event.EventSource?.replace(/\.amazonaws\.com(\.cn)?$/, ''), event.EventName].filter(Boolean).join(':'),
    target: [...new Set((event.Resources ?? []).map((resource) => arnName(resource.ResourceName)).filter(Boolean))].slice(0, 4).join(', '),
    from: sourceIPAddress ?? '',
    ok: !errorCode,
    detail: [errorCode, errorMessage].filter(Boolean).join(': '),
  };
}

export interface ActivityLogEntry {
  eventDataId?: string;
  operationId?: string;
  correlationId?: string;
  eventTimestamp?: string;
  caller?: string;
  operationName?: { value?: string };
  resourceId?: string;
  status?: { value?: string };
  subStatus?: { value?: string; localizedValue?: string };
  httpRequest?: { clientIpAddress?: string };
  properties?: { statusMessage?: string; message?: string };
}

const SETTLED: Record<string, boolean> = { Succeeded: true, Failed: false };

/** Azure writes one line when an operation starts and one when it ends; the end says more, so it stands for both. */
export function activityChanges(entries: readonly ActivityLogEntry[]): CloudChange[] {
  const kept = new Map<string, { change: CloudChange; settled: boolean }>();
  for (const entry of entries) {
    const status = entry.status?.value ?? '';
    const key = `${entry.operationId ?? entry.correlationId ?? entry.eventDataId ?? ''}|${entry.operationName?.value ?? ''}`;
    const settled = status in SETTLED;
    if (kept.has(key) && (kept.get(key)!.settled || !settled)) continue;
    kept.set(key, {
      settled,
      change: {
        id: entry.eventDataId ?? key,
        at: Date.parse(entry.eventTimestamp ?? '') || 0,
        who: entry.caller ?? '',
        what: entry.operationName?.value ?? '',
        target: decodeURIComponent((entry.resourceId ?? '').split('/').pop() ?? ''),
        from: entry.httpRequest?.clientIpAddress ?? '',
        ok: SETTLED[status] ?? null,
        detail: status === 'Failed' ? (entry.properties?.statusMessage ?? entry.subStatus?.localizedValue ?? entry.subStatus?.value ?? '') : '',
      },
    });
  }
  return [...kept.values()].map((item) => item.change).sort((a, b) => b.at - a.at);
}

export interface AuditLogEntry {
  insertId?: string;
  timestamp?: string;
  operation?: { id?: string; first?: boolean; last?: boolean };
  protoPayload?: {
    serviceName?: string;
    methodName?: string;
    resourceName?: string;
    authenticationInfo?: { principalEmail?: string; principalSubject?: string };
    requestMetadata?: { callerIp?: string };
    status?: { code?: number; message?: string };
  };
}

/** Google Cloud writes a long operation twice under one id; the line with the caller's address is the one that tells who asked for it. */
export function auditChanges(entries: readonly AuditLogEntry[]): CloudChange[] {
  const kept = new Map<string, CloudChange>();
  for (const entry of entries) {
    const { protoPayload: payload, operation } = entry;
    const key = operation?.id ?? entry.insertId ?? '';
    const change: CloudChange = {
      id: key,
      at: Date.parse(entry.timestamp ?? '') || 0,
      who: payload?.authenticationInfo?.principalEmail ?? payload?.authenticationInfo?.principalSubject ?? '',
      what: payload?.methodName ?? '',
      target: (payload?.resourceName ?? '').split('/').pop() ?? '',
      from: payload?.requestMetadata?.callerIp ?? '',
      ok: !payload?.status?.code,
      detail: payload?.status?.message ?? '',
    };
    const known = kept.get(key);
    if (!known) kept.set(key, change);
    else kept.set(key, { ...known, from: known.from || change.from, who: known.who || change.who, ok: known.ok === false || change.ok === false ? false : known.ok, detail: known.detail || change.detail, at: Math.min(known.at, change.at) });
  }
  return [...kept.values()].sort((a, b) => b.at - a.at);
}
