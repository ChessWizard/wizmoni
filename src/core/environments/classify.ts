import type { EntryKind, EntryType, Stage } from './model';

export interface ProviderHit {
  provider: string;
  mode: 'live' | 'test' | null;
}

const PROVIDERS: { pattern: RegExp; provider: string; mode?: 'live' | 'test' }[] = [
  { pattern: /^(?:sk|rk|pk)_live_[A-Za-z0-9]{10,}/, provider: 'Stripe', mode: 'live' },
  { pattern: /^(?:sk|rk|pk)_test_[A-Za-z0-9]{10,}/, provider: 'Stripe', mode: 'test' },
  { pattern: /^whsec_[A-Za-z0-9+/=]{10,}/, provider: 'Stripe' },
  { pattern: /^(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/, provider: 'GitHub' },
  { pattern: /^glpat-[A-Za-z0-9_-]{15,}/, provider: 'GitLab' },
  { pattern: /^xox[abeoprs]-[A-Za-z0-9-]{10,}/, provider: 'Slack' },
  { pattern: /^xapp-\d-[A-Za-z0-9-]{10,}/, provider: 'Slack' },
  { pattern: /^(?:AKIA|ASIA)[A-Z0-9]{16}$/, provider: 'AWS' },
  { pattern: /^AIza[A-Za-z0-9_-]{30,}/, provider: 'Google' },
  { pattern: /^ya29\.[A-Za-z0-9_-]{20,}/, provider: 'Google' },
  { pattern: /^sk-ant-[A-Za-z0-9_-]{20,}/, provider: 'Anthropic' },
  { pattern: /^sk-(?:proj-)?[A-Za-z0-9_-]{20,}/, provider: 'OpenAI' },
  { pattern: /^SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/, provider: 'SendGrid' },
  { pattern: /^npm_[A-Za-z0-9]{30,}/, provider: 'npm' },
  { pattern: /^dckr_pat_[A-Za-z0-9_-]{20,}/, provider: 'Docker Hub' },
  { pattern: /^hvs\.[A-Za-z0-9_-]{20,}/, provider: 'Vault' },
];

export function providerOf(value: string): ProviderHit | null {
  const text = value.trim();
  const hit = PROVIDERS.find((item) => item.pattern.test(text));
  return hit ? { provider: hit.provider, mode: hit.mode ?? null } : null;
}

const URL_WITH_LOGIN = /^[a-z][a-z0-9+.-]*:\/\/[^\s/@:]*:[^\s/@]+@[^\s]+$/i;

export function hasLogin(value: string): boolean {
  return URL_WITH_LOGIN.test(value.trim());
}

export function isKeyFile(value: string): boolean {
  return /-----BEGIN [A-Z0-9 ]+-----/.test(value) || (/^\s*\{/.test(value) && /"private_key"\s*:/.test(value));
}

export function looksRandom(value: string): boolean {
  const text = value.trim();
  if (text.length < 20 || /\s/.test(text) || /^[a-z][a-z0-9+.-]*:\/\//i.test(text) || /^[a-z]+(?:[-_.][a-z]+)*$/i.test(text) || /^[\d.,:-]+$/.test(text)) return false;
  const counts = new Map<string, number>();
  for (const char of text) counts.set(char, (counts.get(char) ?? 0) + 1);
  let entropy = 0;
  for (const count of counts.values()) entropy -= (count / text.length) * Math.log2(count / text.length);
  return entropy >= 3.4 && /\d/.test(text) && /[A-Za-z]/.test(text);
}

const CI_KEY = /^(?:CI|NPM|NODE_AUTH|DOCKER(?:HUB)?|REGISTRY|GHCR|DEPLOY|RELEASE|SONAR|CODECOV)_/;
const SECRET_WORD = /(?:^|_)(?:TOKEN|SECRET|PASSWORD|PASSWD|PASS|PWD|CREDENTIALS?|PRIVATE_KEY|API_?KEY|ACCESS_KEY|SECRET_KEY|AUTH_KEY)(?:_|$)/;

export function guessType(key: string, value: string): EntryType {
  const name = key.toUpperCase();
  if (isKeyFile(value)) return 'certificate';
  if (hasLogin(value)) return 'connection';
  if (/(?:^|_)(?:DATABASE|POSTGRES|MYSQL|REDIS|MONGO(?:DB)?|AMQP|NATS|CLICKHOUSE)_(?:URL|URI|DSN)$/.test(name) && value.includes('://') && value.includes('@')) return 'connection';
  if (CI_KEY.test(name) && (SECRET_WORD.test(name) || providerOf(value))) return 'ci';
  if (/(?:^|_)(?:JWT|SESSION|COOKIE|SIGNING|ENCRYPTION|AUTH|CSRF|HMAC|NEXTAUTH)_(?:SECRET|KEY|SALT|PEPPER)(?:_|$)/.test(name) || /_(?:SALT|PEPPER)$/.test(name)) return 'signing';
  if (/(?:^|_)(?:PASSWORD|PASSWD|PASS|PWD)$/.test(name)) return 'password';
  if (/^pk_(?:live|test)_/.test(value.trim())) return 'config';
  if (providerOf(value)) return 'token';
  if (/(?:^|_)(?:PUBLIC|PUBLISHABLE)(?:_|$)/.test(name) || /_(?:URL|URI|HOST|PORT|REGION|NAME|ID|LEVEL|ENV|MODE|TTL|TIMEOUT|LIMIT|ENABLED|EMAIL|USER|USERNAME)$/.test(name)) return 'config';
  if (SECRET_WORD.test(name)) return 'token';
  return looksRandom(value) ? 'token' : 'config';
}

export const VALUE_FLAGS = ['secretLike', 'placeholder', 'short', 'localhost', 'whitespace', 'quotes', 'empty'] as const;
export type ValueFlag = (typeof VALUE_FLAGS)[number];

export interface ValueFacts {
  provider: string | null;
  mode: 'live' | 'test' | null;
  hint: string;
  flags: ValueFlag[];
}

export const NO_FACTS: ValueFacts = { provider: null, mode: null, hint: '', flags: [] };

const PLACEHOLDER = /^(?:change[_-]?me|todo|tbd|xxx+|your[_-].*|example|dummy|placeholder|password|secret|test|<.*>|\.\.\.)$/i;

function secretLike(key: string, value: string): boolean {
  if (/^pk_(?:live|test)_/.test(value.trim())) return false;
  return providerOf(value) !== null || hasLogin(value) || isKeyFile(value) || (SECRET_WORD.test(key.toUpperCase()) && looksRandom(value));
}

export function valueFacts(key: string, type: EntryType, value: string): ValueFacts {
  const text = value.trim();
  const hit = providerOf(value);
  const flags: ValueFlag[] = [];
  if (value === '') return { ...NO_FACTS, flags: ['empty'] };
  if (secretLike(key, value)) flags.push('secretLike');
  if (PLACEHOLDER.test(text)) flags.push('placeholder');
  else if ((type === 'password' || type === 'signing') && value.length < 16) flags.push('short');
  if (/(?:^|[/@])(?:localhost|127\.0\.0\.1|\[::1\])(?::|\/|$)/i.test(value)) flags.push('localhost');
  if (type !== 'certificate' && value !== text) flags.push('whitespace');
  if (text.length > 1 && /^(["']).*\1$/s.test(text)) flags.push('quotes');
  const parts = type === 'connection' ? connectionParts(value) : null;
  const hint = parts ? `${parts.scheme} · ${parts.host}${parts.database ? `/${parts.database}` : ''}` : (hit?.provider ?? '');
  return { provider: hit?.provider ?? null, mode: hit?.mode ?? null, hint: type === 'config' ? '' : hint.slice(0, 160), flags };
}

export function readFacts(value: unknown): ValueFacts {
  if (!value || typeof value !== 'object') return NO_FACTS;
  const raw = value as Partial<ValueFacts>;
  return {
    provider: typeof raw.provider === 'string' ? raw.provider : null,
    mode: raw.mode === 'live' || raw.mode === 'test' ? raw.mode : null,
    hint: typeof raw.hint === 'string' ? raw.hint : '',
    flags: Array.isArray(raw.flags) ? raw.flags.filter((flag): flag is ValueFlag => (VALUE_FLAGS as readonly unknown[]).includes(flag)) : [],
  };
}

export const VALUE_WARNINGS = ['plainSecret', 'testInProduction', 'liveElsewhere', 'placeholder', 'short', 'localhost', 'whitespace', 'quotes', 'empty', 'shared'] as const;
export type ValueWarning = (typeof VALUE_WARNINGS)[number];

export function warningsOf(facts: ValueFacts, kind: EntryKind, stage: Stage): ValueWarning[] {
  const has = (flag: ValueFlag) => facts.flags.includes(flag);
  const out: ValueWarning[] = [];
  if (kind === 'secret' && has('empty')) out.push('empty');
  if (kind === 'variable' && has('secretLike')) out.push('plainSecret');
  if (facts.mode === 'test' && stage === 'production') out.push('testInProduction');
  if (facts.mode === 'live' && stage !== 'production') out.push('liveElsewhere');
  if (kind === 'secret' && has('placeholder')) out.push('placeholder');
  if (kind === 'secret' && has('short')) out.push('short');
  if (has('localhost') && (stage === 'production' || stage === 'staging')) out.push('localhost');
  if (has('whitespace')) out.push('whitespace');
  if (has('quotes')) out.push('quotes');
  return out;
}

export function valueWarnings(input: { key: string; type: EntryType; kind: EntryKind; value: string }, stage: Stage): ValueWarning[] {
  return warningsOf(valueFacts(input.key, input.type, input.value), input.kind, stage);
}

export interface ConnectionParts {
  scheme: string;
  user: string;
  host: string;
  database: string;
}

export function connectionParts(value: string): ConnectionParts | null {
  const match = /^([a-z][a-z0-9+.-]*):\/\/(?:([^\s/@:]*)(?::[^\s/@]*)?@)?([^\s/?#]+)(?:\/([^\s?#]*))?/i.exec(value.trim());
  return match ? { scheme: match[1], user: decode(match[2] ?? ''), host: match[3], database: decode(match[4] ?? '') } : null;
}

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
