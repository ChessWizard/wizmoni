export interface RenewalRequest {
  via: 'cert-manager';
  name: string;
  requestedAt: number;
  by: string;
  previousNotAfter: string | null;
  previousRevision: number | null;
}

export interface ManagedStatus {
  ready: boolean | null;
  readyMessage: string | null;
  notAfter: string | null;
  issuing: boolean;
  issuingMessage: string | null;
  revision: number | null;
  failedAttempts: number | null;
  lastFailureTime: string | null;
}

export const RENEWAL_STATES = ['requested', 'issuing', 'renewed', 'failed', 'stalled'] as const;
export type RenewalState = (typeof RENEWAL_STATES)[number];

const FAIL_AFTER_MS = 2 * 60_000;
const STALL_AFTER_MS = 30 * 60_000;

export function renewalState(request: RenewalRequest, status: ManagedStatus | null, now: number): { state: RenewalState; message: string | null } {
  if (!status) return { state: 'failed', message: 'The certificate is no longer in the namespace.' };
  const newerRevision = status.revision !== null && request.previousRevision !== null && status.revision > request.previousRevision;
  const laterEnd = Boolean(status.notAfter && request.previousNotAfter && Date.parse(status.notAfter) > Date.parse(request.previousNotAfter));
  const firstIssue = request.previousNotAfter === null && request.previousRevision === null && status.notAfter !== null && status.ready === true && !status.issuing;
  if ((newerRevision || laterEnd || firstIssue) && status.ready !== false && !status.issuing) return { state: 'renewed', message: status.readyMessage };
  const failedAt = status.lastFailureTime ? Date.parse(status.lastFailureTime) : Number.NaN;
  if (Number.isFinite(failedAt) && failedAt >= request.requestedAt) return { state: 'failed', message: status.issuingMessage ?? status.readyMessage };
  if (status.issuing) return { state: 'issuing', message: status.issuingMessage };
  if (status.ready === false && now - request.requestedAt > FAIL_AFTER_MS) return { state: 'failed', message: status.readyMessage };
  if (now - request.requestedAt > STALL_AFTER_MS) return { state: 'stalled', message: status.readyMessage };
  return { state: 'requested', message: null };
}

export function readRenewal(value: unknown): RenewalRequest | null {
  if (!value || typeof value !== 'object') return null;
  const item = value as Record<string, unknown>;
  if (item.via !== 'cert-manager' || typeof item.name !== 'string' || typeof item.requestedAt !== 'number') return null;
  return {
    via: 'cert-manager',
    name: item.name,
    requestedAt: item.requestedAt,
    by: typeof item.by === 'string' ? item.by : '',
    previousNotAfter: typeof item.previousNotAfter === 'string' ? item.previousNotAfter : null,
    previousRevision: typeof item.previousRevision === 'number' ? item.previousRevision : null,
  };
}
