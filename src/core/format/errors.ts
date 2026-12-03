/**
 * A readable reason for a failure. fetch() throws "fetch failed" and keeps the real reason
 * (ECONNREFUSED, ENOTFOUND, a TLS error) in error.cause, so the cause is appended.
 */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause = (error as { cause?: unknown }).cause;
  let reason: string | undefined;
  if (cause && typeof cause === 'object') {
    const detail = cause as { code?: unknown; message?: unknown };
    if (typeof detail.code === 'string') reason = detail.code;
    else if (typeof detail.message === 'string') reason = detail.message;
  }
  return reason && !error.message.includes(reason) ? `${error.message}: ${reason}` : error.message;
}
