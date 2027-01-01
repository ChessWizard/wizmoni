export const PROBLEM_TYPES = ['invalid_request', 'authentication', 'permission', 'not_found', 'conflict', 'rate_limit', 'channel', 'server'] as const;
export type ProblemType = (typeof PROBLEM_TYPES)[number];

export const PROBLEMS = {
  invalid_json: { status: 400, type: 'invalid_request' },
  invalid_parameter: { status: 400, type: 'invalid_request' },
  invalid_file: { status: 400, type: 'invalid_request' },
  key_missing: { status: 401, type: 'authentication' },
  key_invalid: { status: 401, type: 'authentication' },
  key_expired: { status: 401, type: 'authentication' },
  key_revoked: { status: 401, type: 'authentication' },
  session_missing: { status: 401, type: 'authentication' },
  session_invalid: { status: 401, type: 'authentication' },
  session_expired: { status: 401, type: 'authentication' },
  secret_key_in_browser: { status: 403, type: 'permission' },
  origin_not_allowed: { status: 403, type: 'permission' },
  network_not_allowed: { status: 403, type: 'permission' },
  scope_missing: { status: 403, type: 'permission' },
  room_not_allowed: { status: 403, type: 'permission' },
  contact_not_allowed: { status: 403, type: 'permission' },
  sign_in_required: { status: 403, type: 'permission' },
  feature_off: { status: 403, type: 'permission' },
  route_not_found: { status: 404, type: 'not_found' },
  bot_not_found: { status: 404, type: 'not_found' },
  conversation_not_found: { status: 404, type: 'not_found' },
  message_not_found: { status: 404, type: 'not_found' },
  file_not_found: { status: 404, type: 'not_found' },
  session_not_found: { status: 404, type: 'not_found' },
  ticket_not_found: { status: 404, type: 'not_found' },
  meeting_not_found: { status: 404, type: 'not_found' },
  action_item_not_found: { status: 404, type: 'not_found' },
  method_not_allowed: { status: 405, type: 'invalid_request' },
  bot_paused: { status: 409, type: 'conflict' },
  channel_not_ready: { status: 409, type: 'conflict' },
  conversation_busy: { status: 409, type: 'conflict' },
  conversation_closed: { status: 409, type: 'conflict' },
  idempotency_mismatch: { status: 409, type: 'conflict' },
  request_in_progress: { status: 409, type: 'conflict' },
  whatsapp_window_closed: { status: 409, type: 'conflict' },
  meeting_conflict: { status: 409, type: 'conflict' },
  reference_taken: { status: 409, type: 'conflict' },
  too_large: { status: 413, type: 'invalid_request' },
  unsupported_media_type: { status: 415, type: 'invalid_request' },
  rate_limited: { status: 429, type: 'rate_limit' },
  daily_limit: { status: 429, type: 'rate_limit' },
  internal: { status: 500, type: 'server' },
  answer_failed: { status: 502, type: 'server' },
  channel_failed: { status: 502, type: 'channel' },
  assistant_not_ready: { status: 503, type: 'server' },
  unavailable: { status: 503, type: 'server' },
} as const satisfies Record<string, { status: number; type: ProblemType }>;

export type ProblemCode = keyof typeof PROBLEMS;
export const PROBLEM_CODES = Object.keys(PROBLEMS) as ProblemCode[];

export interface ProblemExtra {
  param?: string;
  detail?: string;
  retryAfter?: number;
}

export interface ProblemBody {
  error: { type: ProblemType; code: ProblemCode; message: string; param?: string; detail?: string; requestId: string };
}

/** A refusal the caller is meant to read: a stable code, a sentence that says what to do, and the HTTP status that goes with it. */
export class ApiProblem extends Error {
  readonly status: number;
  readonly type: ProblemType;

  constructor(
    readonly code: ProblemCode,
    message: string,
    readonly extra: ProblemExtra = {},
  ) {
    super(message);
    this.name = 'ApiProblem';
    this.status = PROBLEMS[code].status;
    this.type = PROBLEMS[code].type;
  }

  body(requestId: string): ProblemBody {
    const { param, detail } = this.extra;
    return { error: { type: this.type, code: this.code, message: this.message, ...(param ? { param } : {}), ...(detail ? { detail } : {}), requestId } };
  }
}
