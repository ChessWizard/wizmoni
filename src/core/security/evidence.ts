import type { ResultParams, Say } from './results';

export const EVIDENCE_LIMIT = 12_000;
const LONGEST_TEXT = 400;

const sizeOf = (value: unknown): number => JSON.stringify(value)?.length ?? 0;

function shorter(value: unknown): unknown {
  if (typeof value === 'string') return value.length > LONGEST_TEXT ? `${value.slice(0, LONGEST_TEXT)}…` : value;
  if (Array.isArray(value)) return value.map(shorter);
  return value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shorter(item)])) : value;
}

/** Makes evidence small enough to keep: long texts are cut first, then the longest lists lose their end, so that what stays keeps its shape. */
export function fitEvidence(value: Record<string, unknown>, limit = EVIDENCE_LIMIT): Record<string, unknown> {
  if (sizeOf(value) <= limit) return value;
  const fitted = shorter(value) as Record<string, unknown>;
  while (sizeOf(fitted) > limit) {
    const lists = Object.entries(fitted).filter((entry): entry is [string, unknown[]] => Array.isArray(entry[1]) && entry[1].length > 1);
    if (!lists.length) return { ...Object.fromEntries(Object.entries(fitted).filter(([, item]) => typeof item !== 'object')), cut: true };
    const [key, items] = lists.reduce((longest, entry) => (sizeOf(entry[1]) > sizeOf(longest[1]) ? entry : longest));
    fitted[key] = items.slice(0, Math.floor(items.length / 2));
  }
  return { ...fitted, cut: true };
}

/** Everything a check may note down that has a name of its own on screen and in reports. */
export const EVIDENCE_FIELDS = [
  ...['accepts', 'account', 'accounts', 'active', 'address', 'alerts', 'aliases', 'answer', 'answered', 'answeredWithoutSignIn', 'answers', 'answersAnyone', 'answersWithoutTls', 'any', 'anyone', 'asOf', 'asked', 'at'],
  ...['backups', 'bind', 'broadScope', 'buckets', 'checked', 'clients', 'commands', 'conditions', 'containers', 'cookies', 'credentials', 'cve', 'cvss', 'days', 'dmarc', 'domains', 'doors', 'encrypted', 'exploited', 'extensions'],
  ...['files', 'fixed', 'found', 'fromAnywhere', 'fullRights', 'functions', 'grants', 'guarded', 'headers', 'holds', 'hosts', 'hours', 'images', 'ingressAll', 'inside', 'instances', 'issue', 'keys', 'lastSuccess', 'latest', 'line', 'lines'],
  ...['managers', 'matched', 'matches', 'missing', 'mounted', 'name', 'names', 'namespace', 'networks', 'newest', 'open', 'openUsers', 'osLogin', 'outside', 'owners', 'partial', 'places', 'plain', 'plainAddresses', 'plainClients', 'policies', 'port', 'ports'],
  ...['problems', 'product', 'projectKeys', 'protectedMode', 'protocols', 'publicAddress', 'published', 'raised', 'read', 'repositories', 'requests', 'rights', 'roles', 'routes', 'rows', 'rules', 'sample', 'schemas', 'secureBoot', 'seen', 'serialPort', 'serverOffersTls'],
  ...['setting', 'settings', 'sha1', 'shares', 'sites', 'sources', 'spf', 'stage', 'starts', 'state', 'strong', 'superuser', 'superusers', 'tables', 'targets', 'texts', 'tls', 'tlsRequired', 'tokens', 'total', 'tunnelled', 'types'],
  ...['unread', 'until', 'users', 'usersRead', 'version', 'vulnerabilities', 'withoutPassword', 'writable'],
] as const;

/** Marks a rule of the cloud accounts in evidence, whose words are kept apart from those of findings. */
export const CLOUD_RULE = 'cloud:';

const FIELDS: ReadonlySet<string> = new Set(EVIDENCE_FIELDS);

/** Values the checks write as a word of their own, with the words people read instead. */
export const EVIDENCE_CODES = {
  alert: ['dependency', 'code', 'secret'],
  cache: ['session', 'login'],
  form: ['plain', 'get'],
  header: ['missing', 'weak'],
  jwt: ['unsigned', 'endless', 'long'],
  login: ['mfa', 'lockout', 'passwordLength', 'register', 'usernames', 'impersonation'],
  mail: ['spfMissing', 'spfOpen', 'spfTwice', 'dmarcMissing', 'dmarcWatching'],
  rating: ['critical', 'high', 'medium', 'low'],
  role: ['everyone', 'service', 'owners'],
  sql: ['everyone', 'plain', 'backups'],
  token: ['pat', 'key'],
} as const;
type CodeFamily = keyof typeof EVIDENCE_CODES;

const CODED: Record<string, Partial<Record<string, CodeFamily>>> = {
  'security.cloud.roles': { what: 'role' },
  'security.cloud.sql': { problems: 'sql' },
  'security.mail.spoofing': { what: 'mail' },
  'security.repository.alerts': { kind: 'alert', rating: 'rating' },
  'security.version.vulnerable': { rating: 'rating' },
  'security.web.cache': { what: 'cache' },
  'security.web.forms': { problem: 'form' },
  'security.web.headers': { state: 'header' },
  'security.web.jwt': { what: 'jwt' },
  'security.web.libraries': { rating: 'rating' },
  'security.zitadel.login': { settings: 'login' },
  'security.zitadel.tokens': { type: 'token' },
};

const HIDDEN: ReadonlySet<string> = new Set(['about', 'attackIds', 'cut', 'cwe', 'findingIds', 'fix', 'from', 'links', 'rule', 'severity', 'type']);
const SILENT: ReadonlySet<string> = new Set(['action', 'address', 'agent', 'application', 'branch', 'condition', 'container', 'domain', 'file', 'host', 'id', 'kind', 'member', 'method', 'name', 'path', 'place', 'problem', 'rating', 'repository', 'role', 'service', 'site', 'status', 'target', 'text', 'title', 'type', 'url', 'user', 'value', 'what', 'where']);
const TIMES: ReadonlySet<string> = new Set(['at', 'lastSuccess']);
const ONLY_WHEN_TRUE: ReadonlySet<string> = new Set(['exploited', 'partial']);

export interface EvidenceWords {
  say: Say;
  number: (value: number) => string;
  moment: (at: number) => string;
}

export interface EvidenceLine {
  label: string;
  values: string[];
}

type Item = Record<string, unknown>;
const isItem = (value: unknown): value is Item => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const nothing = (value: unknown) => value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length);
const quiet = (field: string, value: unknown) => nothing(value) || (value === false && ONLY_WHEN_TRUE.has(field));

class Reader {
  constructor(
    private readonly check: string,
    private readonly words: EvidenceWords,
  ) {}

  label(field: string): string {
    return FIELDS.has(field) ? this.words.say(`security.evidence.field.${field}`) : field;
  }

  private coded(field: string, value: string): string {
    const { say } = this.words;
    if (field === 'types' || (field === 'type' && this.check.startsWith('security.attack.'))) return say(`attack.type.${value}`) || value;
    if (field === 'stage') return say(`attack.stage.${value}`) || value;
    if (field === 'product') return say(`scan.product.${value}`) || value;
    if (field === 'state' && this.check === 'security.backup.missing') return say(`scan.backup.${value}`) || value;
    const family = CODED[this.check]?.[field];
    const word = family === 'rating' ? value.toLowerCase() : value;
    return family && (EVIDENCE_CODES[family] as readonly string[]).includes(word) ? say(`security.evidence.${family}.${word}`) : value;
  }

  private condition({ target, path, op, value }: Item): string {
    const { say } = this.words;
    const subject = nothing(path) ? say(`check.target.${String(target)}`) || String(target) : String(path);
    return [subject, say(`check.op.${String(op)}`) || String(op), op === 'exists' || op === 'notExists' ? '' : String(value)].filter(Boolean).join(' ');
  }

  one(field: string, value: unknown): string {
    if (field === 'condition' && isItem(value)) return this.condition(value);
    if (typeof value === 'string') return this.coded(field, value);
    if (typeof value === 'number') return TIMES.has(field) ? this.words.moment(value) : field === 'port' || field === 'open' || field === 'inside' || field === 'status' ? String(value) : this.words.number(value);
    if (typeof value === 'boolean') return this.words.say(value ? 'common.yes' : 'common.no');
    return isItem(value) ? this.item(value).join('; ') : nothing(value) ? '—' : String(value);
  }

  private part(field: string, value: unknown): string {
    if (quiet(field, value)) return '';
    if (field === 'count') return `${this.one(field, value)}×`;
    if (field === 'headers' && Array.isArray(value)) return value.filter(isItem).map((item) => `${this.one('name', item.name)}: ${nothing(item.state) ? this.one('value', item.value) : this.one('state', item.state)}`).join(', ');
    if (field === 'answer' && isItem(value)) return `${this.label(field)}: ${this.one('status', value.status)}`;
    if (field === 'problems' && Array.isArray(value) && value.some(isItem)) return `${this.label(field)}: ${value.filter(isItem).map((item) => `${this.one('id', item.id)} (${[this.one('rating', item.rating), nothing(item.fixed) ? '' : `${this.label('fixed')}: ${this.one('fixed', item.fixed)}`].filter(Boolean).join(', ')})`).join(', ')}`;
    const text = Array.isArray(value) ? value.map((item) => this.one(field, item)).join(', ') : this.one(field, value);
    return SILENT.has(field) || CODED[this.check]?.[field] ? text : `${this.label(field)}: ${text}`;
  }

  /** One thing the check found, as the lines a person reads. */
  item(item: Item): string[] {
    if (typeof item.rule === 'string' && isItem(item.params)) {
      const cloud = item.rule.startsWith(CLOUD_RULE);
      const said = this.words.say(cloud ? `cloudsec.rule.${item.rule.slice(CLOUD_RULE.length)}.message` : `rule.${item.rule}.message`, item.params as ResultParams);
      return [cloud && typeof item.account === 'string' ? `${item.account}: ${said}` : said];
    }
    if (Array.isArray(item.found)) {
      const { found, ...place } = item;
      const at = this.item(place).join(' · ');
      return found.map((entry: unknown) => [at, isItem(entry) ? this.item(entry).join(' · ') : this.one('found', entry)].filter(Boolean).join(' — '));
    }
    if (Array.isArray(item.problems) && 'encrypted' in item) return this.item(Object.fromEntries(Object.entries(item).filter(([field]) => field !== 'encrypted' && field !== 'backups')));
    const { file, line, repository, site, method, path, ...rest } = item;
    const place = file !== undefined ? [this.one('repository', repository ?? ''), `${this.one('file', file)}${nothing(line) ? '' : `:${String(line)}`}`].filter(Boolean).join(' ') : [`${nothing(method) ? '' : `${String(method)} `}${nothing(site) ? '' : String(site)}${nothing(path) ? '' : String(path)}`][0];
    const known = file !== undefined ? rest : { ...(repository === undefined ? {} : { repository }), ...(line === undefined ? {} : { line }), ...rest };
    return [[place, ...Object.entries(known).filter(([field]) => !HIDDEN.has(field) || field === 'type').map(([field, value]) => this.part(field, value))].filter(Boolean).join(' · ')];
  }
}

/** What a check noted down, in words: one line per field, with the things it found as readable texts. */
export function evidenceLines(row: { check: string; evidence: Record<string, unknown> }, words: EvidenceWords, most = 30): EvidenceLine[] {
  const reader = new Reader(row.check, words);
  const lines = Object.entries(row.evidence).flatMap(([field, value]): EvidenceLine[] => {
    if (HIDDEN.has(field) || quiet(field, value)) return [];
    const values = Array.isArray(value) ? value.flatMap((entry) => (isItem(entry) ? reader.item(entry) : [reader.one(field, entry)])) : isItem(value) ? reader.item(value) : [reader.one(field, value)];
    const shown = values.filter(Boolean);
    return shown.length ? [{ label: reader.label(field), values: shown.length > most ? [...shown.slice(0, most), `+${words.number(shown.length - most)}`] : shown }] : [];
  });
  return row.evidence.cut === true ? [...lines, { label: '', values: [words.say('security.evidence.cut')] }] : lines;
}
