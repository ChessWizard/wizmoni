export const FAILURE_CLASSES = ['agent', 'policy', 'timeout', 'refused', 'unreachable', 'server', 'http', 'dns', 'network', 'tls', 'auth', 'other'] as const;
export type FailureClass = (typeof FAILURE_CLASSES)[number];

const PATTERNS: [FailureClass, RegExp][] = [
  ['agent', /agent on the customer.s server|connection to the customer.s server was lost|through the agent|check code of this server/i],
  ['policy', /not allowed on this server|(reading|taking|changing|running) .* is not allowed|access is paused on the server|access of the server has ended|may not be reached|not one of the services that may be reached|what is allowed on the server has changed/i],
  ['auth', /answered (401|403|407)\b|NOAUTH|WRONGPASS|permission|denied|not enough privileges|unauthori[sz]ed|forbidden|authentication failed|access denied|invalid credentials|token exchange failed|credential|ExpiredToken|InvalidClientTokenId|UnrecognizedClient|SignatureDoesNotMatch|AuthFailure|OptInRequired|AuthorizationFailed|InvalidAuthenticationToken|AADSTS\d/i],
  ['dns', /ENOTFOUND|EAI_AGAIN|EAI_NONAME|EAI_FAIL|getaddrinfo|name resolution|could not resolve/i],
  ['refused', /ECONNREFUSED|connection refused/i],
  ['timeout', /ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT|UND_ERR_HEADERS_TIMEOUT|UND_ERR_BODY_TIMEOUT|timed? ?out|timeout expired|no answer from|no connection to .* within|stopped answering|TimeoutError|aborted due to timeout/i],
  ['unreachable', /EHOSTUNREACH|EHOSTDOWN|no route to host/i],
  ['network', /ENETUNREACH|ENETDOWN|ECONNRESET|EPIPE|ECONNABORTED|UND_ERR_SOCKET|UND_ERR_CLOSED|socket hang up|other side closed|connection is closed|connection terminated/i],
  ['tls', /CERT_|certificate|self[- ]signed|UNABLE_TO_VERIFY|ERR_TLS|ERR_SSL|DEPTH_ZERO|\bSSL\b|\bTLS\b|handshake/i],
  ['http', /^(Throttling|ThrottledException|RequestLimitExceeded|TooManyRequests|SlowDown|OperationNotAllowed)/i],
  ['server', /answered 5\d\d\b|internal error|^(InternalFailure|InternalError|InternalServerError|ServerException|ServiceUnavailable|HTTP 5\d\d)|starting up|shutting down|too many (clients|connections)|answered \w+ with an error|failed to be ready/i],
  ['server', /\b(LOADING|MASTERDOWN|TRYAGAIN|BUSY)\b/],
  ['http', /answered [1-4]\d\d\b|expected \d{3}|^HTTP [1-4]\d\d/i],
];

export function classifyFailure(error: string | null | undefined, statusCode: number | null = null): FailureClass | null {
  if (statusCode !== null && statusCode > 0) {
    if (statusCode === 401 || statusCode === 403 || statusCode === 407) return 'auth';
    if (statusCode >= 500) return 'server';
    if (!error || /answered|expected/i.test(error)) return 'http';
  }
  if (!error) return null;
  for (const [name, pattern] of PATTERNS) if (pattern.test(error)) return name;
  return 'other';
}

export function targetSide(failure: FailureClass | null): boolean {
  return failure === 'refused' || failure === 'server' || failure === 'timeout' || failure === 'unreachable';
}

export function accessGap(failure: FailureClass | null): boolean {
  return failure === 'agent' || failure === 'policy';
}

export function networkish(failure: FailureClass | null): boolean {
  return failure === 'dns' || failure === 'network' || failure === 'timeout' || failure === 'unreachable';
}

export interface ReachOutcome {
  resourceId: string;
  at: number;
  ok: boolean;
  failure: FailureClass | null;
}

export interface LocalOutage {
  failing: number;
  total: number;
}

export const OUTAGE_WINDOW_MS = 120_000;
export const OUTAGE_MIN_FAILING = 3;

export function localOutage(outcomes: ReachOutcome[], now: number, windowMs = OUTAGE_WINDOW_MS): LocalOutage | null {
  const latest = new Map<string, ReachOutcome>();
  for (const outcome of outcomes) {
    if (outcome.at < now - windowMs || outcome.at > now + 1_000) continue;
    const previous = latest.get(outcome.resourceId);
    if (!previous || previous.at <= outcome.at) latest.set(outcome.resourceId, outcome);
  }
  const total = latest.size;
  let failing = 0;
  for (const outcome of latest.values()) if (!outcome.ok && networkish(outcome.failure)) failing += 1;
  return failing >= OUTAGE_MIN_FAILING && failing * 2 >= total ? { failing, total } : null;
}

export interface ReachContext {
  outage: LocalOutage | null;
  peerSeen?: boolean | null;
  /** Read from the API of its cloud: a reading that fails says nothing about the resource itself. */
  throughCloud?: boolean;
}

const OWN_TEXT = /^(?:collect|weblog)\.error\.\w+$/;

export function errorParam(error: string): string {
  return OWN_TEXT.test(error) ? `msg:${error}` : error;
}

export function failureParams(error: string, failure: FailureClass | null, reach: ReachContext | undefined): Record<string, string | number> {
  return {
    error: errorParam(error),
    cause: `msg:reach.cause.${failure ?? 'other'}`,
    ...(reach?.outage ? { failing: reach.outage.failing, total: reach.outage.total } : {}),
  };
}

export type Verdict = 'down' | 'unreadable';

export function verdictOf(failure: FailureClass | null, reach: ReachContext | undefined): Verdict {
  if (reach?.outage || reach?.peerSeen === true || reach?.throughCloud) return 'unreadable';
  return targetSide(failure) ? 'down' : 'unreadable';
}
