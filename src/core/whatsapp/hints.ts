export const SEND_HINTS = ['token', 'permission', 'rate', 'pair', 'experiment', 'unreachable', 'allowed', 'billing', 'window', 'limits', 'healthy', 'media', 'template', 'values', 'paused', 'form', 'register', 'blocked', 'number'] as const;
export type SendHint = (typeof SEND_HINTS)[number];

const HINTS: Record<string, SendHint> = {
  '0': 'token',
  '190': 'token',
  '3': 'permission',
  '10': 'permission',
  '200': 'permission',
  '4': 'rate',
  '80007': 'rate',
  '130429': 'rate',
  '131056': 'pair',
  '130472': 'experiment',
  '131026': 'unreachable',
  '131030': 'allowed',
  '131042': 'billing',
  '131047': 'window',
  '131048': 'limits',
  '131049': 'healthy',
  '131053': 'media',
  '132001': 'template',
  '132000': 'values',
  '132012': 'values',
  '132015': 'paused',
  '132016': 'paused',
  '132068': 'form',
  '132069': 'form',
  '133010': 'register',
  '131031': 'blocked',
  '368': 'blocked',
  '33': 'number',
};

export function sendHint(error: string | null | undefined): SendHint | null {
  const code = /#(\d{1,6})\b/.exec(error ?? '')?.[1];
  return code ? (HINTS[code] ?? null) : null;
}
