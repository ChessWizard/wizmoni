import type { ResourceKind } from '../resources/kinds';
import type { Severity } from '../rules/types';
import type { HeaderBag, HeaderCheck } from '../web/headers';
import { checkHeaders } from '../web/headers';
import type { CheckOutcome } from './checks';
import { failed, passed, skipped, unreadable, worstOf } from './checks';
import type { InputHit } from './inputs';
import { INPUT_CHECKS } from './inputs';
import type { PageFindings } from './pages';
import { scriptSeverity } from './pages';
import { listed } from './stores';
import { byRating, ratingSeverity } from './vulnerabilities';

export const FOREIGN_ORIGIN = 'https://security-check.example';
export const PROBE_BYTES = 64 * 1024;
export const SCAN_AGENT = 'wizmoni-security-check';

export interface ProbeAnswer {
  status: number;
  headers: HeaderBag;
  body: string;
}

export const PROBE_CHECKS = ['security.web.files', 'security.web.debug', 'security.web.listing', 'security.web.errors', 'security.web.redirects', 'security.web.methods', 'security.web.consoles', 'security.web.graphql'] as const;
export type ProbeCheck = (typeof PROBE_CHECKS)[number];

export interface SiteProbe {
  id: string;
  check: ProbeCheck;
  method: 'GET' | 'TRACE' | 'OPTIONS';
  path: string;
  severity: Severity;
  hit: (answer: ProbeAnswer) => boolean;
}

function headerText(headers: HeaderBag, name: string): string {
  const value = headers[name];
  return Array.isArray(value) ? value.join(', ') : (value ?? '');
}

const page = (answer: ProbeAnswer) => /html/i.test(headerText(answer.headers, 'content-type')) || /^\s*(<!doctype html|<html)/i.test(answer.body);
const ok = (answer: ProbeAnswer, pattern: RegExp) => answer.status === 200 && pattern.test(answer.body);
const plain = (answer: ProbeAnswer, pattern: RegExp) => ok(answer, pattern) && !page(answer);

const file = (id: string, path: string, pattern: RegExp, severity: Severity = 'CRIT'): SiteProbe => ({ id, check: 'security.web.files', method: 'GET', path, severity, hit: (answer) => plain(answer, pattern) });
const debug = (id: string, path: string, pattern: RegExp, severity: Severity): SiteProbe => ({ id, check: 'security.web.debug', method: 'GET', path, severity, hit: (answer) => ok(answer, pattern) });
const tool = (id: string, path: string, pattern: RegExp, severity: Severity): SiteProbe => ({ id, check: 'security.web.consoles', method: 'GET', path, severity, hit: (answer) => ok(answer, pattern) });
const graphql = (path: string): SiteProbe => ({ id: `schema ${path}`, check: 'security.web.graphql', method: 'GET', path: `${path}?query=${encodeURIComponent('{__schema{queryType{name}}}')}`, severity: 'WARN', hit: (answer) => ok(answer, /"__schema"\s*:\s*\{\s*"queryType"/) });
const ZIP = /^PK\u0003\u0004/;
const GZIP = /^\u001f(\ufffd|\u008b)/;
const listing = (path: string): SiteProbe => ({ id: `listing ${path}`, check: 'security.web.listing', method: 'GET', path, severity: 'WARN', hit: (answer) => ok(answer, /<title>\s*(Index of|Directory listing for|Listing directory)\b|<h1>\s*(Index of|Directory listing for)\b/i) });

export const ERROR_SIGNS = /Traceback \(most recent call last\)|\bat [\w$.<>]+ \((?:\/|[A-Za-z]:\\|node:|file:)[^)]*:\d+:\d+\)|Exception in thread|\bat (?:java|org|com|sun|javax)\.[\w.$]+\([\w]+\.java:\d+\)|SQLSTATE\[|\bORA-\d{5}\b|PG::\w+Error|syntax error at or near|You have an error in your SQL syntax|Whitelabel Error Page|You're seeing this error because you have <code>DEBUG = True|Werkzeug Debugger|<title>Action Controller: Exception caught|goroutine \d+ \[running\]|Stack trace:\s*#0/;

export const SITE_PROBES: readonly SiteProbe[] = [
  file('env', '/.env', /^\s*(export\s+)?[A-Z][A-Z0-9_]{2,}\s*=/m),
  file('env production', '/.env.production', /^\s*(export\s+)?[A-Z][A-Z0-9_]{2,}\s*=/m),
  file('git head', '/.git/HEAD', /^ref: refs\/|^[0-9a-f]{40}\s*$/),
  file('git config', '/.git/config', /^\s*\[core\]/m),
  file('aws credentials', '/.aws/credentials', /aws_access_key_id/i),
  file('ssh key', '/id_rsa', /-----BEGIN [A-Z ]*PRIVATE KEY-----/),
  file('npm token', '/.npmrc', /_authToken|_password/),
  file('password file', '/.htpasswd', /^[^:\s]+:(\$|\{SHA\}|[./0-9A-Za-z]{13}$)/m),
  file('database dump', '/backup.sql', /^\s*(--|CREATE TABLE|INSERT INTO|SET )/im),
  file('database dump', '/dump.sql', /^\s*(--|CREATE TABLE|INSERT INTO|SET )/im),
  file('compose file', '/docker-compose.yml', /^\s*services\s*:/m, 'WARN'),
  file('folder index', '/.DS_Store', /Bud1/, 'INFO'),
  file('php settings', '/wp-config.php.bak', /DB_PASSWORD/),
  file('php settings', '/config.php.bak', /<\?php/),
  file('env local', '/.env.local', /^\s*(export\s+)?[A-Z][A-Z0-9_]{2,}\s*=/m),
  file('env copy', '/.env.bak', /^\s*(export\s+)?[A-Z][A-Z0-9_]{2,}\s*=/m),
  file('subversion', '/.svn/entries', /^\d+\s*$/m, 'WARN'),
  file('mercurial', '/.hg/requires', /^(revlogv1|store|fncache|dotencode)$/m, 'WARN'),
  file('ssh key', '/.ssh/id_ed25519', /-----BEGIN [A-Z ]*PRIVATE KEY-----/),
  file('server key', '/server.key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/),
  file('editor upload settings', '/.vscode/sftp.json', /"(password|privateKeyPath|host)"\s*:/),
  file('whole site', '/backup.zip', ZIP),
  file('whole site', '/backup.tar.gz', GZIP),
  file('error log', '/error_log', /\bPHP (Fatal|Warning|Notice|Parse)/, 'WARN'),
  file('application log', '/storage/logs/laravel.log', /^\[\d{4}-\d{2}-\d{2}[^\]]*\] \w+\.(ERROR|INFO|DEBUG)/m, 'WARN'),
  file('application log', '/debug.log', /(ERROR|DEBUG|INFO|WARN)\b.{0,200}\n/, 'WARN'),
  file('image recipe', '/Dockerfile', /^\s*FROM\s+\S+/m, 'WARN'),
  file('dependency list', '/composer.lock', /"packages"\s*:\s*\[/, 'INFO'),
  file('dependency list', '/package-lock.json', /"lockfileVersion"\s*:/, 'INFO'),
  debug('go profiler', '/debug/pprof/', /Types of profiles available|\/debug\/pprof\/heap/, 'WARN'),
  debug('go variables', '/debug/vars', /"memstats"\s*:/, 'WARN'),
  debug('spring environment', '/actuator/env', /"propertySources"\s*:/, 'CRIT'),
  debug('spring actuator', '/actuator', /"_links"\s*:.*"(env|heapdump|beans|configprops)"/s, 'WARN'),
  debug('apache status', '/server-status', /Apache Server Status for/i, 'WARN'),
  debug('nginx status', '/nginx_status', /^Active connections:\s*\d+/m, 'INFO'),
  debug('php information', '/phpinfo.php', /<title>phpinfo\(\)|PHP Version \d/i, 'WARN'),
  debug('metrics', '/metrics', /^# (HELP|TYPE) \w+/m, 'INFO'),
  debug('api description', '/swagger.json', /"(swagger|openapi)"\s*:\s*"/, 'INFO'),
  debug('api description', '/openapi.json', /"(swagger|openapi)"\s*:\s*"/, 'INFO'),
  debug('symfony profiler', '/_profiler/latest', /Symfony Profiler/i, 'WARN'),
  debug('api description', '/v3/api-docs', /"(swagger|openapi)"\s*:\s*"/, 'INFO'),
  debug('api description', '/swagger/index.html', /<title>Swagger UI<\/title>/i, 'INFO'),
  debug('python console', '/console', /Werkzeug[\s\S]{0,2000}Interactive Console|<h1>Interactive Console<\/h1>/i, 'CRIT'),
  debug('rails routes', '/rails/info/routes', /Routes match in priority from top to bottom/i, 'WARN'),
  debug('laravel error page', '/_ignition/health-check', /"can_execute_commands"\s*:\s*true/, 'CRIT'),
  debug('laravel telescope', '/telescope/requests', /<title>[^<]*Telescope/i, 'CRIT'),
  debug('django toolbar', '/__debug__/render_panel/', /djdt|debug toolbar/i, 'WARN'),
  debug('server trace', '/trace.axd', /<title>[^<]*Application Trace/i, 'WARN'),
  debug('error records', '/elmah.axd', /Error Log for/i, 'WARN'),
  tool('phpMyAdmin', '/phpmyadmin/', /<title>[^<]*phpMyAdmin/i, 'WARN'),
  tool('Adminer', '/adminer.php', /<title>[^<]*Adminer/i, 'WARN'),
  tool('pgAdmin', '/pgadmin4/login', /pgAdmin 4/i, 'WARN'),
  tool('Grafana', '/grafana/login', /grafanaBootData/, 'INFO'),
  tool('Kibana', '/app/kibana', /kbn-injected-metadata|<title>Elastic<\/title>/i, 'WARN'),
  tool('Jenkins', '/jenkins/login', /<title>[^<]*\[?Jenkins\]?/i, 'INFO'),
  tool('Portainer', '/portainer/', /<title>Portainer/i, 'WARN'),
  tool('RabbitMQ', '/rabbitmq/', /<title>RabbitMQ Management/i, 'WARN'),
  tool('Prometheus', '/prometheus/graph', /<title>Prometheus/i, 'WARN'),
  tool('Prometheus settings', '/api/v1/status/config', /"yaml"\s*:\s*"/, 'CRIT'),
  tool('Traefik', '/dashboard/', /<title>Traefik/i, 'WARN'),
  tool('Traefik settings', '/api/rawdata', /"routers"\s*:\s*\{/, 'CRIT'),
  tool('Elasticsearch', '/_cat/indices', /^\s*(green|yellow|red)\s+(open|close)\s/m, 'CRIT'),
  tool('Solr', '/solr/', /<title>Solr Admin/i, 'CRIT'),
  tool('H2 console', '/h2-console/', /<title>H2 Console/i, 'CRIT'),
  tool('Container registry', '/v2/_catalog', /"repositories"\s*:\s*\[/, 'CRIT'),
  tool('Flower', '/flower/', /<title>Flower/i, 'WARN'),
  tool('Horizon', '/horizon/dashboard', /<title>[^<]*Horizon/i, 'WARN'),
  tool('WordPress sign-in', '/wp-login.php', /id="loginform"/, 'INFO'),
  tool('WordPress users', '/wp-json/wp/v2/users', /^\s*\[\s*\{[\s\S]*"slug"\s*:/, 'WARN'),
  graphql('/graphql'),
  graphql('/api/graphql'),
  graphql('/v1/graphql'),
  listing('/uploads/'),
  listing('/files/'),
  listing('/static/'),
  listing('/assets/'),
  listing('/backup/'),
  { id: 'missing page', check: 'security.web.errors', method: 'GET', path: '/security-check-of-a-page-that-is-not-there', severity: 'WARN', hit: (answer) => answer.status >= 400 && ERROR_SIGNS.test(answer.body) },
  { id: 'broken encoding', check: 'security.web.errors', method: 'GET', path: '/security-check/%c0%ff', severity: 'WARN', hit: (answer) => answer.status >= 400 && ERROR_SIGNS.test(answer.body) },
  { id: 'double slash', check: 'security.web.redirects', method: 'GET', path: '//security-check.example/%2f..', severity: 'WARN', hit: (answer) => leavesSite(answer) },
  { id: 'return address', check: 'security.web.redirects', method: 'GET', path: `/login?${['next', 'url', 'redirect', 'redirect_uri', 'return', 'returnTo', 'continue', 'callbackUrl'].map((name) => `${name}=${encodeURIComponent(`${FOREIGN_ORIGIN}/`)}`).join('&')}`, severity: 'WARN', hit: (answer) => leavesSite(answer) },
  { id: 'WebDAV', check: 'security.web.methods', method: 'OPTIONS', path: '/', severity: 'INFO', hit: (answer) => /\b(PROPFIND|MKCOL|PROPPATCH)\b/.test(`${headerText(answer.headers, 'allow')} ${headerText(answer.headers, 'access-control-allow-methods')}`) },
  { id: 'TRACE', check: 'security.web.methods', method: 'TRACE', path: '/', severity: 'INFO', hit: (answer) => answer.status === 200 && /^TRACE \//m.test(answer.body) },
];

function leavesSite(answer: ProbeAnswer): boolean {
  const location = headerText(answer.headers, 'location').trim();
  if (answer.status < 300 || answer.status >= 400 || !location) return false;
  try {
    return new URL(location, 'https://own.invalid').hostname === new URL(FOREIGN_ORIGIN).hostname;
  } catch {
    return false;
  }
}

export interface ProbeFound {
  id: string;
  check: ProbeCheck;
  path: string;
  severity: Severity;
}

export interface SiteFacts {
  url: string;
  outside: boolean | null;
  error: string | null;
  status: number | null;
  headers: HeaderBag;
  plain: { status: number; location: string } | 'closed' | null;
  oldProtocols: string[] | null;
  probes: { found: ProbeFound[]; asked: number; failed: number } | null;
  ciphers: CipherFacts | null;
  page: PageFindings | null;
  inputs: { found: InputHit[]; asked: number; failed: number } | null;
}

export interface CipherFacts {
  accepted: CipherClass[];
  modern: boolean | null;
}

export const CIPHER_CLASSES = {
  anonymous: { name: 'anonymous', ciphers: 'aNULL', severity: 'WARN' },
  tripleDes: { name: '3DES', ciphers: 'DES-CBC3-SHA:ECDHE-RSA-DES-CBC3-SHA:EDH-RSA-DES-CBC3-SHA', severity: 'WARN' },
  rc4: { name: 'RC4', ciphers: 'RC4-SHA:RC4-MD5:ECDHE-RSA-RC4-SHA', severity: 'WARN' },
  noForwardSecrecy: { name: 'RSA key exchange', ciphers: 'AES128-GCM-SHA256:AES256-GCM-SHA384:AES128-SHA256:AES256-SHA256:AES128-SHA:AES256-SHA', severity: 'INFO' },
  sha1: { name: 'CBC with SHA-1', ciphers: 'ECDHE-ECDSA-AES128-SHA:ECDHE-RSA-AES128-SHA:ECDHE-ECDSA-AES256-SHA:ECDHE-RSA-AES256-SHA', severity: 'INFO' },
} as const;
export type CipherClass = keyof typeof CIPHER_CLASSES;

export function siteName(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export function corsProblem(headers: HeaderBag): { any: boolean; credentials: boolean } | null {
  const origin = headerText(headers, 'access-control-allow-origin').trim();
  const credentials = /^true$/i.test(headerText(headers, 'access-control-allow-credentials').trim());
  if (origin === FOREIGN_ORIGIN || origin === 'null') return { any: true, credentials };
  return null;
}

export function cookieFlags(headers: HeaderBag, secure: boolean): HeaderCheck | undefined {
  return checkHeaders(headers, secure).find((item) => item.id === 'cookies');
}

const SESSION = /sess|auth|token|jwt|sid|login|remember|connect\.sid/i;
const DISCLOSING = new Set(['server', 'poweredBy']);
const SAFETY = new Set(['hsts', 'csp', 'nosniff', 'frame']);
const API_SAFETY = new Set(['hsts', 'nosniff']);

function sites(facts: readonly SiteFacts[], what: (fact: SiteFacts) => string): string {
  return listed(facts.map((fact) => `${siteName(fact.url)}${what(fact) ? ` (${what(fact)})` : ''}`), 4);
}

export function siteOutcomes(kind: ResourceKind, facts: readonly SiteFacts[], chosen: ReadonlySet<string>): CheckOutcome[] {
  const out: CheckOutcome[] = [];
  const add = (key: string, make: () => CheckOutcome) => {
    if (chosen.has(key)) out.push(make());
  };
  const read = facts.filter((fact) => fact.error === null && fact.status !== null);
  const none = (key: string): CheckOutcome | null => {
    if (!facts.length) return skipped(key, 'noAddress');
    if (!read.length) return unreadable(key, facts[0].error ?? '');
    return null;
  };

  add('security.web.https', () => {
    const key = 'security.web.https';
    if (!facts.length) return skipped(key, 'noAddress');
    const open = facts.filter((fact) => fact.url.startsWith('http:') && fact.outside !== null);
    const answersPlain = facts.filter((fact) => fact.url.startsWith('https:') && fact.plain !== null && fact.plain !== 'closed' && !(fact.plain.status >= 300 && fact.plain.status < 400 && /^https:/i.test(fact.plain.location)) && fact.plain.status < 400);
    if (open.length || answersPlain.length) {
      const outside = open.some((fact) => fact.outside);
      return failed(key, outside ? 'CRIT' : answersPlain.length ? 'WARN' : 'INFO', { items: listed([...open, ...answersPlain].map((fact) => siteName(fact.url))), count: open.length + answersPlain.length }, { plainAddresses: open.map((fact) => fact.url), answersWithoutTls: answersPlain.map((fact) => ({ url: fact.url, answer: fact.plain })) });
    }
    return passed(key, { sites: facts.length });
  });

  add('security.web.tls', () => {
    const key = 'security.web.tls';
    const secure = facts.filter((fact) => fact.url.startsWith('https:'));
    if (!secure.length) return skipped(key, facts.length ? 'noTls' : 'noAddress');
    const tested = secure.filter((fact) => fact.oldProtocols !== null);
    if (!tested.length) return unreadable(key, secure.find((fact) => fact.error)?.error ?? '');
    const weak = tested.filter((fact) => fact.oldProtocols?.length);
    return weak.length ? failed(key, 'WARN', { items: sites(weak, (fact) => (fact.oldProtocols ?? []).join(', ')), count: weak.length }, { sites: weak.map((fact) => ({ url: fact.url, protocols: fact.oldProtocols })) }) : passed(key, { sites: tested.length });
  });

  add('security.web.headers', () => {
    const key = 'security.web.headers';
    const missing = none(key);
    if (missing) return missing;
    const wanted = kind === 'api' ? API_SAFETY : SAFETY;
    const lacking = read.map((fact) => ({ fact, checks: checkHeaders(fact.headers, fact.url.startsWith('https:')).filter((item) => wanted.has(item.id) && item.state !== 'ok') })).filter((entry) => entry.checks.length);
    if (!lacking.length) return passed(key, { sites: read.length });
    const severity = kind === 'api' ? 'INFO' : worstOf(lacking.flatMap((entry) => (entry.fact.outside === false ? ['INFO' as const] : entry.checks.map((item) => item.severity)))) ?? 'INFO';
    const names = new Map(lacking.map((entry) => [entry.fact.url, entry.checks.map((item) => HEADER_NAME[item.id] ?? item.id).join(', ')]));
    return failed(key, severity, { items: sites(lacking.map((entry) => entry.fact), (fact) => names.get(fact.url) ?? ''), count: lacking.length }, { sites: lacking.map((entry) => ({ url: entry.fact.url, headers: entry.checks.map((item) => ({ name: HEADER_NAME[item.id] ?? item.id, state: item.state })) })) });
  });

  add('security.web.cookies', () => {
    const key = 'security.web.cookies';
    const missing = none(key);
    if (missing) return missing;
    const weak = read.map((fact) => ({ fact, check: cookieFlags(fact.headers, fact.url.startsWith('https:')) })).filter((entry) => entry.check?.state === 'weak');
    if (!weak.length) return passed(key, { sites: read.length });
    const session = weak.some((entry) => SESSION.test(entry.check?.value ?? ''));
    const flags = new Map(weak.map((entry) => [entry.fact.url, `${entry.check?.value}: ${entry.check?.detail}`]));
    return failed(key, session ? 'WARN' : 'INFO', { items: sites(weak.map((entry) => entry.fact), (fact) => flags.get(fact.url) ?? ''), count: weak.length }, { sites: weak.map((entry) => ({ url: entry.fact.url, cookies: entry.check?.value, missing: entry.check?.detail })) });
  });

  add('security.web.cors', () => {
    const key = 'security.web.cors';
    const missing = none(key);
    if (missing) return missing;
    const open = read.map((fact) => ({ fact, cors: corsProblem(fact.headers) })).filter((entry) => entry.cors);
    if (!open.length) return passed(key, { sites: read.length });
    const withSession = open.some((entry) => entry.cors?.credentials);
    return failed(key, withSession ? 'CRIT' : 'WARN', { items: listed(open.map((entry) => siteName(entry.fact.url))), count: open.length, credentials: withSession ? 'true' : 'false' }, { sites: open.map((entry) => ({ url: entry.fact.url, ...entry.cors })) });
  });

  add('security.web.disclosure', () => {
    const key = 'security.web.disclosure';
    const missing = none(key);
    if (missing) return missing;
    const telling = read.map((fact) => ({ fact, checks: checkHeaders(fact.headers, true).filter((item) => DISCLOSING.has(item.id) && item.state !== 'ok') })).filter((entry) => entry.checks.length);
    if (!telling.length) return passed(key, { sites: read.length });
    const values = new Map(telling.map((entry) => [entry.fact.url, entry.checks.map((item) => item.value).join(', ')]));
    return failed(key, 'INFO', { items: sites(telling.map((entry) => entry.fact), (fact) => values.get(fact.url) ?? ''), count: telling.length }, { sites: telling.map((entry) => ({ url: entry.fact.url, headers: entry.checks.map((item) => ({ name: HEADER_NAME[item.id] ?? item.id, value: item.value })) })) });
  });

  add('security.tls.ciphers', () => {
    const key = 'security.tls.ciphers';
    const secure = facts.filter((fact) => fact.url.startsWith('https:'));
    if (!secure.length) return skipped(key, facts.length ? 'noTls' : 'noAddress');
    const tested = secure.filter((fact) => fact.ciphers !== null);
    if (!tested.length) return unreadable(key, secure.find((fact) => fact.error)?.error ?? '');
    const names = (fact: SiteFacts) => [...(fact.ciphers?.accepted ?? []).map((item) => CIPHER_CLASSES[item].name), ...(fact.ciphers?.modern === false ? ['no TLS 1.3'] : [])];
    const weak = tested.filter((fact) => names(fact).length);
    if (!weak.length) return passed(key, { sites: tested.length });
    return failed(key, worstOf(weak.flatMap((fact) => (fact.ciphers?.accepted ?? []).map((item) => CIPHER_CLASSES[item].severity))) ?? 'INFO', { items: sites(weak, (fact) => names(fact).join(', ')), count: weak.length }, { sites: weak.map((fact) => ({ url: fact.url, accepts: names(fact) })) });
  });

  const pages = <T>(key: string, needsHtml: boolean, pick: (page: PageFindings) => readonly T[], shown: (item: T) => string, severity: (items: readonly T[], pages: readonly PageFindings[]) => Severity, evidence: (item: T) => unknown, extra: (items: readonly T[]) => Record<string, string | number> = () => ({})) =>
    add(key, () => {
      const missing = none(key);
      if (missing) return missing;
      const opened = read.flatMap((fact) => (fact.page && (!needsHtml || fact.page.html) ? [{ fact, page: fact.page }] : []));
      if (!opened.length) return skipped(key, 'notHtml');
      const found = opened.map((entry) => ({ ...entry, items: pick(entry.page) })).filter((entry) => entry.items.length);
      if (!found.length) return passed(key, { sites: opened.length, texts: opened.reduce((sum, entry) => sum + entry.page.read, 0) });
      const all = found.flatMap((entry) => entry.items);
      return failed(key, severity(all, found.map((entry) => entry.page)), { items: listed(all.map(shown), 4), count: all.length, site: siteName(found[0].fact.url), ...extra(all) }, { sites: found.map((entry) => ({ url: entry.fact.url, found: entry.items.slice(0, 30).map(evidence) })) });
    });

  pages('security.web.mixed', true, (page) => page.mixed, (item) => item.url, (items) => (items.some((item) => item.active) ? 'WARN' : 'INFO'), (item) => item);
  pages('security.web.forms', true, (page) => page.forms, (item) => item.action, (items) => (items.some((item) => item.problem === 'plain') ? 'CRIT' : 'WARN'), (item) => item);
  pages('security.web.scripts', true, (page) => page.scripts.unpinned, (item) => item, (_items, found) => worstOf(found.map(scriptSeverity)) ?? 'INFO', (item) => item);
  pages('security.web.cache', false, (page) => (page.cache ? [page.cache] : []), (item) => item.value || 'Cache-Control: —', (items) => (items.some((item) => item.what === 'session') ? 'WARN' : 'INFO'), (item) => item);
  pages('security.web.internal', false, (page) => page.internal, (item) => item, () => 'INFO', (item) => item);
  pages('security.web.jwt', false, (page) => page.tokens, (item) => `${item.where}: ${TOKEN_WORDS[item.what]}`, (items) => (items.some((item) => item.what === 'unsigned') ? 'CRIT' : items.some((item) => item.what === 'endless') ? 'WARN' : 'INFO'), (item) => item);
  pages('security.web.leak', false, (page) => page.leaks, (item) => `${item.kind} (${item.where})`, (items) => worstOf(items.map((item) => item.severity)) ?? 'WARN', (item) => ({ kind: item.kind, starts: item.shown, where: item.where }), (items) => ({ kind: items[0].kind }));
  pages('security.web.libraries', false, (page) => page.libraries.filter((library) => library.problems.length), (item) => `${item.name} ${item.version}`, (items) => (items.some((item) => item.problems.some((problem) => ratingSeverity(problem.rating) !== 'INFO')) ? 'WARN' : 'INFO'), (item) => ({ name: item.name, version: item.version, url: item.url, problems: byRating(item.problems).slice(0, 10).map((problem) => ({ id: problem.id, rating: problem.rating, fixed: problem.below, text: problem.text })) }), (items) => ({ name: items[0].name, version: items[0].version, problems: items.reduce((sum, item) => sum + item.problems.length, 0) }));
  pages('security.web.default_page', false, (page) => (page.standard ? [page.standard] : []), (item) => item, () => 'INFO', (item) => item);

  for (const key of INPUT_CHECKS) {
    add(key, () => {
      if (!facts.length) return skipped(key, 'noAddress');
      const asked = facts.filter((fact) => fact.inputs !== null);
      if (!asked.length || asked.every((fact) => (fact.inputs?.asked ?? 0) === (fact.inputs?.failed ?? 0))) return unreadable(key, facts.find((fact) => fact.error)?.error ?? '');
      const found = asked.flatMap((fact) => (fact.inputs?.found ?? []).filter((hit) => hit.check === key).map((hit) => ({ fact, hit })));
      if (!found.length) return passed(key, { sites: asked.length });
      return failed(key, worstOf(found.map((entry) => entry.hit.severity)) ?? 'WARN', { items: listed(found.map((entry) => `${siteName(entry.fact.url)}${entry.hit.path.split('?')[0]}`), 4), count: found.length, what: listed(found.map((entry) => entry.hit.what), 4) }, { answers: found.map((entry) => ({ site: siteName(entry.fact.url), path: entry.hit.path, what: entry.hit.what })) });
    });
  }

  for (const key of PROBE_CHECKS) {
    add(key, () => {
      if (!facts.length) return skipped(key, 'noAddress');
      const asked = facts.filter((fact) => fact.probes !== null);
      if (!asked.length || asked.every((fact) => (fact.probes?.asked ?? 0) === (fact.probes?.failed ?? 0))) return unreadable(key, facts.find((fact) => fact.error)?.error ?? '');
      const found = asked.flatMap((fact) => (fact.probes?.found ?? []).filter((probe) => probe.check === key).map((probe) => ({ fact, probe })));
      if (!found.length) return passed(key, { asked: SITE_PROBES.filter((probe) => probe.check === key).map((probe) => probe.path), sites: asked.length });
      return failed(key, worstOf(found.map((entry) => entry.probe.severity)) ?? 'WARN', { items: listed(found.map((entry) => `${siteName(entry.fact.url)}${entry.probe.path.split('?')[0]}`), 4), count: found.length }, { answers: found.map((entry) => ({ site: siteName(entry.fact.url), path: entry.probe.path, what: entry.probe.id })) });
    });
  }
  return out;
}

const TOKEN_WORDS = { unsigned: 'alg none', endless: 'no exp', long: 'long exp' } as const;

const HEADER_NAME: Record<string, string> = {
  hsts: 'Strict-Transport-Security',
  csp: 'Content-Security-Policy',
  nosniff: 'X-Content-Type-Options',
  frame: 'X-Frame-Options',
  referrer: 'Referrer-Policy',
  permissions: 'Permissions-Policy',
  server: 'Server',
  poweredBy: 'X-Powered-By',
};
