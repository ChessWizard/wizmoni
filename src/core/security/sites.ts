import type { ResourceKind } from '../resources/kinds';
import type { Severity } from '../rules/types';
import type { HeaderBag, HeaderCheck } from '../web/headers';
import { checkHeaders } from '../web/headers';
import type { CheckOutcome } from './checks';
import { failed, passed, skipped, unreadable, worstOf } from './checks';
import { listed } from './stores';

export const FOREIGN_ORIGIN = 'https://security-check.example';
export const PROBE_BYTES = 64 * 1024;
export const SCAN_AGENT = 'wizmoni-security-check';

export interface ProbeAnswer {
  status: number;
  headers: HeaderBag;
  body: string;
}

export type ProbeCheck = 'security.web.files' | 'security.web.debug' | 'security.web.listing' | 'security.web.errors' | 'security.web.redirects' | 'security.web.methods';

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
  listing('/uploads/'),
  listing('/files/'),
  listing('/static/'),
  listing('/assets/'),
  listing('/backup/'),
  { id: 'missing page', check: 'security.web.errors', method: 'GET', path: '/security-check-of-a-page-that-is-not-there', severity: 'WARN', hit: (answer) => answer.status >= 400 && ERROR_SIGNS.test(answer.body) },
  { id: 'broken encoding', check: 'security.web.errors', method: 'GET', path: '/security-check/%c0%ff', severity: 'WARN', hit: (answer) => answer.status >= 400 && ERROR_SIGNS.test(answer.body) },
  { id: 'double slash', check: 'security.web.redirects', method: 'GET', path: '//security-check.example/%2f..', severity: 'WARN', hit: (answer) => leavesSite(answer) },
  { id: 'return address', check: 'security.web.redirects', method: 'GET', path: `/login?${['next', 'url', 'redirect', 'redirect_uri', 'return', 'returnTo', 'continue', 'callbackUrl'].map((name) => `${name}=${encodeURIComponent(`${FOREIGN_ORIGIN}/`)}`).join('&')}`, severity: 'WARN', hit: (answer) => leavesSite(answer) },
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
}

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

  for (const key of ['security.web.files', 'security.web.debug', 'security.web.listing', 'security.web.errors', 'security.web.redirects', 'security.web.methods'] as const) {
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
