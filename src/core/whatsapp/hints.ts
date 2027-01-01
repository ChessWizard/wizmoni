export const SEND_HINTS = [
  'token',
  'permission',
  'rate',
  'pair',
  'experiment',
  'unreachable',
  'allowed',
  'billing',
  'window',
  'limits',
  'healthy',
  'media',
  'template',
  'values',
  'paused',
  'disabled',
  'form',
  'register',
  'blocked',
  'number',
  'country',
  'barred',
  'later',
  'self',
  'displayName',
  'classified',
  'stopped',
  'username',
  'marketing',
  'policy',
  'long',
  'invalid',
  'terms',
] as const;
export type SendHint = (typeof SEND_HINTS)[number];

const HINTS: Record<string, SendHint> = {
  '0': 'token',
  '190': 'token',
  '3': 'permission',
  '10': 'permission',
  '131005': 'permission',
  '4': 'rate',
  '80007': 'rate',
  '130429': 'rate',
  '131056': 'pair',
  '130472': 'experiment',
  '131026': 'unreachable',
  '131030': 'allowed',
  '131032': 'allowed',
  '131042': 'billing',
  '131047': 'window',
  '131048': 'limits',
  '131064': 'classified',
  '131049': 'healthy',
  '131066': 'healthy',
  '131050': 'stopped',
  '131052': 'media',
  '131053': 'media',
  '132001': 'template',
  '132000': 'values',
  '132012': 'values',
  '132018': 'values',
  '132005': 'long',
  '132007': 'policy',
  '132015': 'paused',
  '132016': 'disabled',
  '132068': 'form',
  '132069': 'form',
  '133010': 'register',
  '131045': 'register',
  '131031': 'blocked',
  '368': 'blocked',
  '33': 'number',
  '130497': 'country',
  '130403': 'barred',
  '1': 'later',
  '2': 'later',
  '131000': 'later',
  '131016': 'later',
  '131057': 'later',
  '133004': 'later',
  '131021': 'self',
  '131037': 'displayName',
  '131062': 'username',
  '131063': 'marketing',
  '100': 'invalid',
  '131008': 'invalid',
  '131009': 'invalid',
  '131051': 'invalid',
  '135000': 'invalid',
  '134011': 'terms',
};

export const RATE_CODES: ReadonlySet<string> = new Set(['4', '80007', '130429', '131056', 'http_429']);
export const RETRY_CODES: ReadonlySet<string> = new Set([...RATE_CODES, '2', '131016']);
export const TEMPLATE_CODES: ReadonlySet<string> = new Set(['100', '131008', '131009', '132000', '132001', '132012', '132018']);

const CHANNEL_HINTS: ReadonlySet<SendHint> = new Set(['token', 'permission', 'rate', 'register', 'blocked', 'number', 'billing', 'displayName', 'classified', 'limits', 'later', 'terms']);
const CONTENT_HINTS: ReadonlySet<SendHint> = new Set(['media', 'form', 'invalid', 'values', 'template', 'long', 'policy']);

export function hintOfCode(code: string): SendHint | null {
  const number = Number(code);
  return HINTS[code] ?? (/^\d+$/.test(code) && number >= 200 && number <= 299 ? 'permission' : null);
}

export function sendHint(error: string | null | undefined): SendHint | null {
  const code = /#(\d{1,6})\b/.exec(error ?? '')?.[1];
  return code ? hintOfCode(code) : null;
}

export interface FailedSend {
  code: string;
  status: number;
}

function turnedDown({ code, status }: FailedSend): boolean {
  return status >= 400 && status < 500 && ![401, 402, 403, 429].includes(status) && !code.startsWith('AUTH_');
}

export function contentRefused(failure: FailedSend): boolean {
  const hint = hintOfCode(failure.code);
  return hint ? CONTENT_HINTS.has(hint) : turnedDown(failure);
}

export function channelTrouble(failure: FailedSend): boolean {
  const hint = hintOfCode(failure.code);
  return hint ? CHANNEL_HINTS.has(hint) : !turnedDown(failure);
}
