import type { Severity } from '../rules/types';

export interface Leak {
  kind: string;
  shown: string;
  severity: Severity;
  where: string;
}

interface LeakPattern {
  kind: string;
  pattern: RegExp;
  severity: Severity;
}

const PATTERNS: readonly LeakPattern[] = [
  { kind: 'Private key', pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/g, severity: 'CRIT' },
  { kind: 'AWS access key', pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, severity: 'CRIT' },
  { kind: 'AWS secret key', pattern: /aws_?secret_?access_?key["']?\s*[:=]\s*["'][A-Za-z0-9/+]{40}["']/gi, severity: 'CRIT' },
  { kind: 'Google service account', pattern: /"type"\s*:\s*"service_account"/g, severity: 'CRIT' },
  { kind: 'Google OAuth secret', pattern: /\bGOCSPX-[\w-]{20,}/g, severity: 'CRIT' },
  { kind: 'Google API key', pattern: /\bAIza[\w-]{35}\b/g, severity: 'INFO' },
  { kind: 'Stripe secret key', pattern: /\b(?:sk|rk)_live_[A-Za-z0-9]{16,}\b/g, severity: 'CRIT' },
  { kind: 'Stripe webhook secret', pattern: /\bwhsec_[A-Za-z0-9+/=]{20,}/g, severity: 'CRIT' },
  { kind: 'GitHub token', pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{30,})\b/g, severity: 'CRIT' },
  { kind: 'GitLab token', pattern: /\bglpat-[\w-]{20,}/g, severity: 'CRIT' },
  { kind: 'Slack token', pattern: /\bxox[abeoprs]-[\w-]{10,}|\bxapp-\d-[\w-]{20,}/g, severity: 'CRIT' },
  { kind: 'Slack webhook', pattern: /https:\/\/hooks\.slack\.com\/services\/T\w+\/B\w+\/\w+/g, severity: 'WARN' },
  { kind: 'Anthropic key', pattern: /\bsk-ant-[\w-]{20,}/g, severity: 'CRIT' },
  { kind: 'OpenAI key', pattern: /\bsk-(?:proj-|svcacct-)[\w-]{32,}|\bsk-[A-Za-z0-9]{48}\b/g, severity: 'CRIT' },
  { kind: 'SendGrid key', pattern: /\bSG\.[\w-]{16,}\.[\w-]{16,}/g, severity: 'CRIT' },
  { kind: 'Brevo key', pattern: /\bxkeysib-[a-f0-9]{40,}/g, severity: 'CRIT' },
  { kind: 'Mailgun key', pattern: /\bkey-[0-9a-f]{32}\b/g, severity: 'CRIT' },
  { kind: 'Telegram bot token', pattern: /\b\d{8,10}:AA[\w-]{33}\b/g, severity: 'CRIT' },
  { kind: 'Meta access token', pattern: /\bEAA[A-Za-z0-9]{60,}\b/g, severity: 'CRIT' },
  { kind: 'npm token', pattern: /\bnpm_[A-Za-z0-9]{36}\b/g, severity: 'CRIT' },
  { kind: 'Docker Hub token', pattern: /\bdckr_pat_[\w-]{20,}/g, severity: 'CRIT' },
  { kind: 'Hugging Face token', pattern: /\bhf_[A-Za-z0-9]{30,}\b/g, severity: 'CRIT' },
  { kind: 'Shopify token', pattern: /\bshp(?:at|ca|pa|ss)_[a-fA-F0-9]{32}\b/g, severity: 'CRIT' },
  { kind: 'Vault token', pattern: /\bhvs\.[\w-]{24,}/g, severity: 'CRIT' },
  { kind: 'Azure storage key', pattern: /AccountKey=[A-Za-z0-9+/=]{60,}/g, severity: 'CRIT' },
];

const DATABASE = /\b(postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|rediss?|amqps?|nats|clickhouse|mssql):\/\/([^\s:@/"'<>`]+):([^\s@/"'<>`]+)@([\w.-]+)/g;
const SAMPLE_HOST = /^(localhost|127\.|0\.0\.0\.0|host|hostname|example\.|db$|database$)|example\.(com|org|net)$|\.example$/i;
const SAMPLE_WORD = /^(password|passwd|pass|pwd|secret|user|x+|\*+|\.+|\$?\{.*\}?|<.*)$/i;
const TOKEN = /\beyJ[\w-]{8,}\.(eyJ[\w-]{8,})\.[\w-]{8,}/g;

function decoded(part: string): Record<string, unknown> | null {
  try {
    const text = atob(part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '='));
    const value = JSON.parse(text) as unknown;
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function shown(value: string): string {
  const start = value.slice(0, Math.min(8, Math.floor(value.length / 4)));
  return `${start}… (${value.length})`;
}

export function leaksIn(text: string, where: string): Leak[] {
  const found = new Map<string, Leak>();
  const add = (kind: string, value: string, severity: Severity) => {
    if (!found.has(`${kind}|${value}`)) found.set(`${kind}|${value}`, { kind, shown: shown(value), severity, where });
  };
  for (const { kind, pattern, severity } of PATTERNS) for (const match of text.matchAll(pattern)) add(kind, match[0], severity);
  for (const match of text.matchAll(DATABASE)) {
    const [, scheme, , password, host] = match;
    if (!SAMPLE_HOST.test(host) && !SAMPLE_WORD.test(password)) add('Database address with a password', `${scheme}://${host}`, 'CRIT');
  }
  for (const match of text.matchAll(TOKEN)) if (decoded(match[1])?.role === 'service_role') add('Supabase service key', match[0], 'CRIT');
  return [...found.values()];
}

export interface TokenProblem {
  what: 'unsigned' | 'endless' | 'long';
  where: string;
  days: number | null;
}

const LONG_DAYS = 90;

export function tokenProblems(text: string, where: string, now: number): TokenProblem[] {
  const found = new Map<string, TokenProblem>();
  for (const match of text.matchAll(/\b(eyJ[\w-]{8,})\.(eyJ[\w-]{8,})\.([\w-]*)/g)) {
    const head = decoded(match[1]);
    const body = decoded(match[2]);
    if (!head || !body || typeof head.alg !== 'string') continue;
    if (/^none$/i.test(head.alg)) found.set(`unsigned|${where}`, { what: 'unsigned', where, days: null });
    else if (typeof body.exp !== 'number') found.set(`endless|${where}`, { what: 'endless', where, days: null });
    else if (body.exp * 1000 - now > LONG_DAYS * 86_400_000) found.set(`long|${where}`, { what: 'long', where, days: Math.round((body.exp * 1000 - now) / 86_400_000) });
  }
  return [...found.values()];
}
