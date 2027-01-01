import type { HostTarget } from '../../hosts/target';
import { hostOf } from '../../hosts/target';
import type { ApiConfig, ClickHouseConfig, NatsConfig, PostgresConfig, ProxyConfig, ProxyEngine, RedisConfig, ResourceKind, WebFramework, WebappConfig, ZitadelConfig } from '../../resources/kinds';

export const GUIDE_ENGINES = ['nginx', 'apache', 'caddy', 'traefik', 'haproxy', 'envoy'] as const;
export type GuideEngine = (typeof GUIDE_ENGINES)[number];

export const GUIDE_PLACES = [
  ...GUIDE_ENGINES,
  'balancer',
  'shell',
  'server',
  'client',
  'app',
  'compose',
  'dockerfile',
  'patch',
  'network',
  'gcloud',
  'awsCli',
  'azureCli',
  'dns',
  'psql',
  'hba',
  'redis',
  'redisCli',
  'clickhouse',
  'clickhouseUsers',
  'clickhouseServer',
  'nats',
  'next',
  'code',
  'page',
  'package',
  'workflow',
  'dependabot',
  'github',
  'gitlab',
  'browser',
  'robots',
  'value',
  'certManager',
] as const;
export type GuidePlace = (typeof GUIDE_PLACES)[number];

export const GUIDE_CHOICES = ['proxy', 'code', 'way'] as const;
/** Codes with the same choice are ways to reach the same thing: one of them is enough. */
export type GuideChoice = (typeof GUIDE_CHOICES)[number];

export interface GuideCode {
  place: GuidePlace;
  lang: string;
  code: string;
  choice?: GuideChoice;
}

export const GUIDE_CARES = [
  'nothing',
  'firewall',
  'address',
  'container',
  'rights',
  'files',
  'memory',
  'secrets',
  'network',
  'machine',
  'cloudRights',
  'cloudRun',
  'bucket',
  'proxy',
  'lockout',
  'login',
  'scram',
  'ownSuperuser',
  'databaseRights',
  'functions',
  'extension',
  'tls',
  'oldClients',
  'redisClients',
  'redisRestart',
  'clickhouse',
  'natsAccounts',
  'natsRestart',
  'hsts',
  'csp',
  'inherit',
  'watched',
  'cookies',
  'cors',
  'code',
  'breach',
  'upgrade',
  'majorUpgrade',
  'dnsDelay',
  'mail',
  'caa',
  'pipeline',
  'branch',
  'leak',
  'realIp',
  'rateLimit',
  'block',
  'backup',
  'rotate',
] as const;
export type GuideCare = (typeof GUIDE_CARES)[number];

export interface GuideLink {
  name: string;
  url: string;
}

/** Everything that turns the general steps of a problem into the exact lines for one resource. */
export interface Guide {
  change: GuideCode[];
  apply: GuideCode[];
  verify: GuideCode[];
  care: GuideCare[];
  links: GuideLink[];
}

export interface GuideSubject {
  name: string;
  kind: ResourceKind | null;
  host: HostTarget;
  engine: ProxyEngine | null;
  framework: WebFramework | null;
  address: string;
  sites: string[];
  fronts: GuideEngine[];
}

export interface GuideFacts {
  params: Record<string, string | number>;
  evidence: Record<string, unknown>;
}

export type GuideDraft = Partial<Omit<Guide, 'care'>> & { care?: GuideCare | GuideCare[] };
export type GuideBuilder = (subject: GuideSubject, facts: GuideFacts) => GuideDraft;

const NOWHERE: HostTarget = { type: 'none' };

export const NO_SUBJECT: GuideSubject = { name: '', kind: null, host: NOWHERE, engine: null, framework: null, address: '', sites: [], fronts: [] };

export function guideEngine(engine: ProxyEngine | null): GuideEngine | null {
  if (engine === 'nginx_plus') return 'nginx';
  return engine && (GUIDE_ENGINES as readonly string[]).includes(engine) ? (engine as GuideEngine) : null;
}

function hostAndPort(url: string): string {
  try {
    return new URL(url.includes('://') ? url : `tcp://${url}`).host;
  } catch {
    return '';
  }
}

function addressOf(kind: ResourceKind, config: unknown): string {
  switch (kind) {
    case 'postgres': {
      const { address, port } = config as PostgresConfig;
      return address ? `${address.includes(':') && !address.startsWith('[') ? `[${address}]` : address}:${port}` : '';
    }
    case 'redis':
      return hostAndPort((config as RedisConfig).address ?? '');
    case 'clickhouse':
      return hostAndPort((config as ClickHouseConfig).url);
    case 'nats': {
      const { serverUrl, monitorUrl } = config as NatsConfig;
      return hostAndPort(serverUrl.split(',')[0].trim() || monitorUrl);
    }
    default:
      return '';
  }
}

function sitesOf(kind: ResourceKind, config: unknown): string[] {
  switch (kind) {
    case 'proxy':
      return (config as ProxyConfig).sites.map((site) => site.url);
    case 'webapp':
      return [(config as WebappConfig).url].filter(Boolean);
    case 'zitadel':
      return [(config as ZitadelConfig).url];
    case 'api':
      return [(config as ApiConfig).health.target].filter(Boolean);
    default:
      return [];
  }
}

export function guideSubject(resource: { name: string; kind: ResourceKind; config: unknown }, fronts: readonly GuideEngine[] = []): GuideSubject {
  const { name, kind, config } = resource;
  const engine = kind === 'proxy' ? (config as ProxyConfig).engine : null;
  const framework = kind === 'webapp' && (config as WebappConfig).framework !== 'auto' ? ((config as WebappConfig).framework as WebFramework) : null;
  const own = guideEngine(engine);
  return { name, kind, host: hostOf(kind, config), engine, framework, address: addressOf(kind, config), sites: sitesOf(kind, config), fronts: own ? [own] : kind === 'proxy' ? [] : [...new Set(fronts)] };
}

export const code = (place: GuidePlace, lang: string, body: string): GuideCode => ({ place, lang, code: body.replace(/^\n+|\s+$/g, '') });

const CODE_LANGUAGES: Readonly<Record<string, string>> = { ts: 'TypeScript', python: 'Python' };

/** Where a code belongs, in words; code of the application names its language as well, since it comes in several. */
export function placeName({ place, lang }: Pick<GuideCode, 'place' | 'lang'>, say: (key: string) => string): string {
  return [say(`security.guide.place.${place}`), place === 'code' ? CODE_LANGUAGES[lang] : ''].filter(Boolean).join(' · ');
}

export const shell = (body: string, place: GuidePlace = 'shell'): GuideCode => code(place, 'bash', body);

/** Marks codes as ways to choose from; when all of them belong to the same place there is nothing to choose. */
export function options(items: readonly GuideCode[], choice: GuideChoice = 'way'): GuideCode[] {
  const ways = new Set(items.map((item) => `${item.place}/${item.lang}`));
  return items.map(({ place, lang, code: body }) => ({ place, lang, code: body, ...(ways.size > 1 ? { choice } : {}) }));
}

const NAMES = {
  host: /^[\w*-]+(\.[\w-]+)*$/,
  variable: /^[A-Za-z_][\w.-]*$/,
  label: /^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$/,
  repository: /^[\w.-]+\/[\w.-]+$/,
  image: /^[\w./:@-]+$/,
  user: /^[\w.@+:-]+$/,
} as const;

/** A name that may stand in a file as it is; anything else is left for the reader to fill in. */
export const named = (value: string, kind: keyof typeof NAMES, fallback: string): string => (NAMES[kind].test(value) ? value : fallback);

export function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object') : [];
}

export function words(value: unknown): string[] {
  return (Array.isArray(value) ? value : []).filter((item): item is string => typeof item === 'string' && item.length > 0);
}

export const textOf = (value: unknown): string => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '');

export const indent = (body: string, by: number): string =>
  body
    .split('\n')
    .map((line) => (line ? ' '.repeat(by) + line : line))
    .join('\n');

/** A word that is safe to paste into a shell command as it is, or the same word in quotes. */
export function quoted(value: string): string {
  return /^[\w@%+=:,./-]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`;
}

export const sqlName = (name: string): string => (/^[a-z_][a-z0-9_$]*$/.test(name) ? name : `"${name.replace(/"/g, '""')}"`);

export const dottedName = (name: string): string => name.split('.').map(sqlName).join('.');

export function slug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'app'
  );
}

export function hostName(url: string): string {
  try {
    return new URL(url.includes('://') ? url : `https://${url}`).hostname.replace(/^\[|\]$/g, '');
  } catch {
    return '';
  }
}

export function portOf(address: string): string {
  return /:(\d{1,5})$/.exec(address)?.[1] ?? '';
}

/** The id of a Google service account: 6 to 30 characters, a letter first. */
export const accountId = (name: string, ending: string): string => `${slug(name).replace(/^[^a-z]+/, '').slice(0, 29 - ending.length).replace(/-+$/, '') || 'own-app'}-${ending}`;

export const OWN_WORDS = /\b(YOUR|NEW)_[A-Z]+(?:_[A-Z]+)*\b/;

/** Whether some words in capitals still have to be replaced before the lines work. */
export function unfinished(guide: Guide): boolean {
  return [...guide.change, ...guide.apply, ...guide.verify].some((item) => OWN_WORDS.test(item.code));
}
