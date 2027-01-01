export const FAILURE_KINDS = ['format', 'key', 'access', 'model', 'rate', 'overloaded', 'context', 'budget', 'interrupted', 'machine', 'cli', 'refused', 'noKey', 'other'] as const;
export type FailureKind = (typeof FAILURE_KINDS)[number];

export interface ReadableFailure {
  kind: FailureKind;
  message: string;
  status: number | null;
  type: string | null;
  requestId: string | null;
  raw: string;
  detailed: boolean;
}

interface ErrorBody {
  type?: unknown;
  message?: unknown;
  request_id?: unknown;
  error?: { type?: unknown; message?: unknown } | null;
}

const RULES: { kind: FailureKind; test: RegExp }[] = [
  { kind: 'format', test: /union types|too many parameters|answer format is too complex|schema(s)? (contains|is) too|compilation|output_config\.format|json_schema/i },
  { kind: 'noKey', test: /no anthropic api key is configured/i },
  { kind: 'key', test: /api key was rejected|authentication_error|invalid x-api-key/i },
  { kind: 'access', test: /no access to this model|permission_error/i },
  { kind: 'model', test: /model was not found|not_found_error/i },
  { kind: 'rate', test: /rate limit|rate_limit_error/i },
  { kind: 'overloaded', test: /overloaded|\b529\b/i },
  { kind: 'context', test: /prompt is too long|too many (input )?tokens|context (window|length|limit)|maximum context|request_too_large|request too large|claude\.error\.tooL/i },
  { kind: 'budget', test: /cut off before it was complete|output budget|did not finish within|stopped without an answer/i },
  { kind: 'interrupted', test: /interrupted: the server restarted/i },
  { kind: 'machine', test: /paired machine|your machine|your agent runs/i },
  { kind: 'cli', test: /claude code is not available|claude exited with|claude code reported an error/i },
  { kind: 'refused', test: /declined this request|refusal/i },
];

function bodyOf(raw: string): { body: ErrorBody; before: string } | null {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const body = JSON.parse(raw.slice(start, end + 1)) as unknown;
    if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
    return { body: body as ErrorBody, before: raw.slice(0, start) };
  } catch {
    return null;
  }
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export function readFailure(input: string | null | undefined): ReadableFailure {
  const raw = (input ?? '').trim();
  let message = raw;
  let status: number | null = null;
  let type: string | null = null;
  let requestId: string | null = null;
  const parsed = bodyOf(raw);
  if (parsed) {
    const inner = parsed.body.error && typeof parsed.body.error === 'object' ? parsed.body.error : null;
    const said = text(inner?.message) ?? text(parsed.body.message);
    type = text(inner?.type) ?? (text(parsed.body.type) !== 'error' ? text(parsed.body.type) : null);
    requestId = text(parsed.body.request_id);
    const prefix = parsed.before.replace(/\b[45]\d\d\s*$/, '').replace(/[\s:]+$/, '').trim();
    const code = parsed.before.match(/\b([45]\d\d)\s*$/);
    if (code) status = Number(code[1]);
    if (said) message = prefix ? `${prefix}: ${said}` : said;
  }
  const statusMatch = status === null ? raw.match(/\b(?:error|status)\s+([45]\d\d)\b/i) : null;
  if (statusMatch) status = Number(statusMatch[1]);
  const requestMatch = requestId === null ? raw.match(/\b(req_[A-Za-z0-9]+)\b/) : null;
  if (requestMatch) requestId = requestMatch[1];
  if (!type) type = raw.match(/\[([a-z_]+_error)\]/)?.[1] ?? raw.match(/\b([a-z]+(?:_[a-z]+)*_error)\b/)?.[1] ?? null;
  message = message.replace(/\s*\[[a-z_]+_error\]/, '').replace(/\s*\(request req_[A-Za-z0-9]+\)/, '').trim();
  const kind = RULES.find((rule) => rule.test.test(raw))?.kind ?? 'other';
  return { kind, message: message || raw, status, type, requestId, raw, detailed: message !== raw || Boolean(requestId) || Boolean(type) };
}
