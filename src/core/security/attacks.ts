import type { AddressRange } from '../net/cidr';
import { inRanges } from '../net/cidr';
import type { Severity } from '../rules/types';
import type { AccessHit } from '../web/access-log';
import { isPrivateIp, maskPath, plainIp, routeOf } from '../web/access-log';
import type { AgentKind } from '../web/agents';
import { classifyAgent } from '../web/agents';
import type { ZitadelEvent } from '../zitadel/events';
import { eventIp, groupOfEvent } from '../zitadel/events';

export const ATTACK_TYPES = ['sqli', 'xss', 'traversal', 'command', 'ssrf', 'protocol', 'secrets', 'admin', 'scanner', 'discovery', 'bruteforce', 'stuffing', 'database', 'flood', 'bots', 'identity', 'privilege'] as const;
export type AttackType = (typeof ATTACK_TYPES)[number];

export const ATTACK_STAGES = ['attempt', 'answered', 'breach'] as const;
export type AttackStage = (typeof ATTACK_STAGES)[number];

export const ATTACK_GROUPS = ['exploit', 'probe', 'login', 'flood', 'bots', 'identity'] as const;
export type AttackGroup = (typeof ATTACK_GROUPS)[number];

export const ATTACK_GROUP: Record<AttackType, AttackGroup> = {
  sqli: 'exploit',
  xss: 'exploit',
  traversal: 'exploit',
  command: 'exploit',
  ssrf: 'exploit',
  protocol: 'exploit',
  secrets: 'probe',
  admin: 'probe',
  scanner: 'probe',
  discovery: 'probe',
  bruteforce: 'login',
  stuffing: 'login',
  database: 'login',
  flood: 'flood',
  bots: 'bots',
  identity: 'identity',
  privilege: 'identity',
};

export const ATTACK_OWASP: Record<AttackType, string | null> = {
  sqli: 'A05',
  xss: 'A05',
  traversal: 'A01',
  command: 'A05',
  ssrf: 'A01',
  protocol: 'A06',
  secrets: 'A02',
  admin: 'A02',
  scanner: null,
  discovery: 'A01',
  bruteforce: 'A07',
  stuffing: 'A07',
  database: 'A07',
  flood: 'A06',
  bots: null,
  identity: 'A07',
  privilege: 'A01',
};

export interface AttackLimits {
  loginFailures: number;
  spreadFailures: number;
  floodPerMinute: number;
  missingRoutes: number;
  botShare: number;
}

export const DEFAULT_LIMITS: AttackLimits = { loginFailures: 20, spreadFailures: 60, floodPerMinute: 600, missingRoutes: 25, botShare: 50 };

export const BURST_MS = 10 * 60_000;

export function limitsWithin(limits: AttackLimits, windowMs: number): AttackLimits {
  const share = Math.min(1, Math.max(0.1, windowMs / BURST_MS));
  const scaled = (value: number, least: number) => Math.max(Math.min(least, value), Math.round(value * share));
  return { ...limits, loginFailures: scaled(limits.loginFailures, 5), spreadFailures: scaled(limits.spreadFailures, 10), missingRoutes: scaled(limits.missingRoutes, 5) };
}

export interface AttackSource {
  address: string;
  requests: number;
  agent: string;
  firstAt: number;
  lastAt: number;
}

export interface AttackRoute {
  method: string;
  path: string;
  requests: number;
  answered: number;
}

export interface AttackReading {
  type: AttackType;
  stage: AttackStage;
  severity: Severity;
  requests: number;
  firstAt: number;
  lastAt: number;
  peakPerMinute: number;
  addresses: number;
  sources: AttackSource[];
  routes: AttackRoute[];
  answers: { ok: number; redirect: number; refused: number; failed: number };
  detail: Record<string, string | number | boolean>;
}

export const KEPT_SOURCES = 25;
export const KEPT_ROUTES = 25;
const KEPT_PATH = 160;

const SIGNS: Record<'sqli' | 'xss' | 'traversal' | 'command' | 'ssrf', RegExp> = {
  sqli: /\bunion\b.{0,60}\bselect\b|[('";]\s*select\b.{1,80}\bfrom\b|\bselect\s+(\*|[\w.`"@]+(\s*,\s*[\w.`"@]+)+|[\w.`"@]+\s*\([^)]*\))\s*from\b|\bselect\b.{0,60}(@@\w+|\b(version|database|user|current_user|sleep|benchmark)\s*\()|['")]\s*\b(or|and)\b\s*(not\s+)?(['"(]\w*['")]?|\w+['")]?)\s*(=|<|>|like\s*['"%(])|\b\d+\s*\b(or|and)\b\s+(not\s+)?(\w+\s*\(|['"(]?\w+['")]?\s*(=|<|>|like\s*['"%(]))|;\s*(drop|truncate|alter|insert|update|delete)\s+(table|into|from|database|\w+\s+set)\b|\b(pg_sleep|sleep|benchmark|extractvalue|updatexml|load_file|xp_cmdshell|randomblob)\s*\(|waitfor\s+delay|information_schema|\/\*!\d{5}/i,
  xss: /<\s*\/?\s*script|javascript\s*:\s*(?=[\w$.]*\s*[(=;`]|['\x22/%`])|<\s*(img|svg|iframe|body|input|video|details|object|embed)\b[^>]*\bon[a-z]+\s*=|\bon(error|load|click|mouseover|focus|toggle)\s*=\s*['"]?\w+|document\s*\.\s*(cookie|location|write)|string\.fromcharcode/i,
  traversal: /(\.\.[/\\]){2,}|(\.\.;\/)|\/etc\/(passwd|shadow|hosts|group)\b|\bboot\.ini\b|\bwin\.ini\b|\/proc\/(self|\d+)\/|php:\/\/(filter|input)|\bfile:\/\/|\\windows\\system32|\u0000/i,
  command: /\$\{\s*(jndi|\w*:?-?j\}?\$?\{?)[^}]*:|\(\)\s*\{\s*[:_]|[;|`]\s*(wget|curl|nc|ncat|bash|sh|cat|id|uname|whoami|chmod|ping|nslookup)\b(?!\s*=)|&\s*(wget|curl|nc|ncat|bash|sh|cat|id|uname|whoami|chmod|ping|nslookup)\b(?!\s*=|&|$)|&&\s*(id|uname|whoami)\b(?!\s*=)|\/bin\/(ba)?sh\b|\$\((id|whoami|curl|wget|uname|cat)\b|allow_url_include|auto_prepend_file|eval-stdin\.php|class\.module\.classloader|__import__\s*\(|invokefunction&function=call_user_func|\bcmd(\.exe)?\s*\/c\b/i,
  ssrf: /[=:]\s*(https?:)?\/\/(169\.254\.169\.254|metadata\.google\.internal|100\.100\.100\.200)|[=]\s*(gopher|dict|ldap|tftp):\/\//i,
};

const INWARD = /[=:]\s*(https?:)?\/\/(localhost|127\.\d|0\.0\.0\.0|\[::1?\])/i;
const COMES_BACK = /([?&])(redirect|redirect_?ur[il]|callback|callback_?url|return|return_?(to|url)|post_logout_redirect_uri|continue|next|origin|referr?er)=[^&]*/gi;

const SECRET_PATH = /(^|\/)(\.env(\.[\w.-]+)?|\.git(\/.*)?|\.svn(\/.*)?|\.hg(\/.*)?|\.aws(\/.*)?|\.ssh(\/.*)?|\.docker\/config\.json|\.kube\/config|\.htpasswd|\.npmrc|\.pypirc|\.netrc|\.vscode\/.*|\.idea\/.*|\.ds_store|id_(rsa|ed25519|dsa)|wp-config\.php[\w.~-]*|config\.(php|ya?ml|json|ini)(\.(bak|old|save|orig|swp)|~)|web\.config|secrets?\.(json|ya?ml|env|txt)|credentials\.(json|csv|txt|ini|xml|ya?ml)|service-?account[\w-]*\.json|database\.ya?ml|docker-compose[\w.-]*\.ya?ml|(backup|dump|database|db|site|www|sql)[\w-]*\.(sql|zip|tar|tar\.gz|tgz|gz|rar|7z|bak))$/i;
const ADMIN_PATH = /(^|\/)(wp-login\.php|wp-admin|xmlrpc\.php|wp-content\/plugins|phpmyadmin|pma|myadmin|adminer[\w.-]*|administrator|manager\/html|jenkins|solr\/admin|struts|owa\/auth|ecp\/[\w./-]*\.(aspx|svc|js)|autodiscover|remote\/login|geoserver|actuator|_ignition|telescope\/requests|boaform|hnap1|cgi-bin|phpinfo\.php|info\.php|shell\.php|cmd\.php|server-status|debug\/default|_profiler|druid\/index|nacos|portal\/redlion|console\/login|vendor\/phpunit)(\/|$|\?|\.)/i;
const TOOLS = /\b(sqlmap|nikto|nmap|masscan|zgrab|nuclei|wpscan|gobuster|dirbuster|dirb|feroxbuster|ffuf|acunetix|nessus|openvas|arachni|w3af|wfuzz|hydra|burp|jaeles|(?<!python-)httpx|netsparker|qualys|whatweb|commix|havij|zmeu|morfeus|l9explore|expanse|censysinspect|leakix)\b/i;
const LOGIN_PATH = /(^|[/_.-])(log[-_]?in|sign[-_]?in|sign[-_]?on|auth|authenticate|authorize|session|sessions|token|password|otp|mfa|2fa|verify|oauth2?|sso)([/_.-]|$)/i;
const RARE_METHODS = new Set(['TRACE', 'TRACK', 'CONNECT', 'DEBUG', 'PROPFIND', 'MKCOL', 'COPY', 'MOVE', 'LOCK', 'UNLOCK', 'SEARCH']);

export function decoded(text: string): string {
  let value = text;
  for (let round = 0; round < 2; round += 1) {
    const next = value.replace(/\+/g, ' ').replace(/(%[0-9a-f]{2})+/gi, (part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return part.replace(/%([0-9a-f]{2})/gi, (_, code: string) => String.fromCharCode(parseInt(code, 16)));
      }
    });
    if (next === value) break;
    value = next;
  }
  return value;
}

function flattened(text: string): string {
  return text.replace(/\/\*(?!!).*?\*\//gs, ' ').replace(/\s+/g, ' ');
}

export function attackTypeOf(hit: Pick<AccessHit, 'method' | 'path' | 'agent' | 'referer'>): AttackType | null {
  const path = decoded(hit.path);
  const flat = flattened(path);
  if (SIGNS.command.test(flat) || SIGNS.command.test(flattened(decoded(hit.agent))) || SIGNS.command.test(flattened(decoded(hit.referer)))) return 'command';
  if (SIGNS.sqli.test(flat)) return 'sqli';
  if (SIGNS.traversal.test(path)) return 'traversal';
  if (SIGNS.ssrf.test(path) || INWARD.test(path.replace(COMES_BACK, '$1'))) return 'ssrf';
  if (SIGNS.xss.test(flat)) return 'xss';
  const plain = path.split(/[?#]/)[0];
  if (SECRET_PATH.test(plain)) return 'secrets';
  if (ADMIN_PATH.test(plain)) return 'admin';
  if (RARE_METHODS.has(hit.method) || (!hit.method && hit.path !== '/' && !hit.path.startsWith('/'))) return 'protocol';
  return null;
}

export function isLoginPath(path: string): boolean {
  return LOGIN_PATH.test(path.split(/[?#]/)[0]);
}

function answersOf(hits: readonly AccessHit[]): AttackReading['answers'] {
  const answers = { ok: 0, redirect: 0, refused: 0, failed: 0 };
  for (const hit of hits) {
    if (hit.status < 300) answers.ok += 1;
    else if (hit.status < 400) answers.redirect += 1;
    else if (hit.status < 500) answers.refused += 1;
    else answers.failed += 1;
  }
  return answers;
}

export function peakOf(times: readonly number[], windowMs = 60_000): number {
  const sorted = [...times].sort((a, b) => a - b);
  let best = 0;
  let start = 0;
  for (let end = 0; end < sorted.length; end += 1) {
    while (sorted[end] - sorted[start] >= windowMs) start += 1;
    best = Math.max(best, end - start + 1);
  }
  return best;
}

export function reaches(times: readonly number[], limit: number): boolean {
  return times.length >= limit && (times.length >= limit * 5 || peakOf(times, BURST_MS) >= limit);
}

export function shownPath(path: string): string {
  const masked = maskPath(path);
  return masked.length > KEPT_PATH ? `${masked.slice(0, KEPT_PATH - 1)}…` : masked;
}

function sourcesOf(hits: readonly AccessHit[]): { addresses: number; sources: AttackSource[] } {
  const all = new Map<string, AttackSource>();
  for (const hit of hits) {
    if (!hit.ip) continue;
    const found = all.get(hit.ip);
    if (found) {
      found.requests += 1;
      found.firstAt = Math.min(found.firstAt, hit.at);
      if (hit.at >= found.lastAt) Object.assign(found, { lastAt: hit.at, agent: hit.agent.slice(0, 160) });
    } else all.set(hit.ip, { address: hit.ip, requests: 1, agent: hit.agent.slice(0, 160), firstAt: hit.at, lastAt: hit.at });
  }
  return { addresses: all.size, sources: [...all.values()].sort((a, b) => b.requests - a.requests).slice(0, KEPT_SOURCES) };
}

function routesOf(hits: readonly AccessHit[], grouped = false): AttackRoute[] {
  const all = new Map<string, AttackRoute>();
  for (const hit of hits) {
    const path = grouped ? routeOf(hit.path) : shownPath(hit.path);
    const key = `${hit.method} ${path}`;
    const route = all.get(key) ?? { method: hit.method, path, requests: 0, answered: 0 };
    route.requests += 1;
    if (hit.status < 300) route.answered += 1;
    all.set(key, route);
  }
  return [...all.values()].sort((a, b) => b.answered - a.answered || b.requests - a.requests).slice(0, KEPT_ROUTES);
}

function reading(type: AttackType, stage: AttackStage, severity: Severity, hits: readonly AccessHit[], detail: AttackReading['detail'] = {}, grouped = false): AttackReading {
  const times = hits.map((hit) => hit.at);
  return {
    type,
    stage,
    severity,
    requests: hits.length,
    firstAt: Math.min(...times),
    lastAt: Math.max(...times),
    peakPerMinute: peakOf(times),
    ...sourcesOf(hits),
    routes: routesOf(hits, grouped),
    answers: answersOf(hits),
    detail,
  };
}

interface TypedHit {
  hit: AccessHit;
  type: AttackType | null;
}

function usualSizes(typed: readonly TypedHit[]): number[] {
  const byPath = new Map<number, Set<string>>();
  const front = new Set<number>();
  for (const { hit, type } of typed) {
    if (hit.status >= 300 || hit.bytes === null) continue;
    const path = hit.path.split('?')[0];
    const paths = byPath.get(hit.bytes) ?? new Set<string>();
    if (paths.size < 4) paths.add(path);
    byPath.set(hit.bytes, paths);
    if (!type && (path === '/' || path === '/index.html')) front.add(hit.bytes);
  }
  return [...byPath.entries()].filter(([bytes, paths]) => front.has(bytes) || paths.size >= 3).map(([bytes]) => bytes);
}

function isUsual(bytes: number, usual: readonly number[]): boolean {
  return usual.some((size) => Math.abs(size - bytes) <= Math.max(8, size * 0.01));
}

function answeredFor(type: AttackType, hits: readonly AccessHit[], usual: readonly number[]): AccessHit[] {
  if (type === 'secrets' || type === 'traversal') return hits.filter((hit) => hit.status >= 200 && hit.status < 300 && hit.method !== 'HEAD' && hit.bytes !== null && hit.bytes > 0 && !isUsual(hit.bytes, usual));
  return [];
}

const LEVEL: Record<'sqli' | 'xss' | 'traversal' | 'command' | 'ssrf' | 'protocol' | 'secrets' | 'admin', { warn: number }> = {
  sqli: { warn: 3 },
  xss: { warn: 5 },
  traversal: { warn: 3 },
  command: { warn: 2 },
  ssrf: { warn: 3 },
  protocol: { warn: 20 },
  secrets: { warn: 20 },
  admin: { warn: 40 },
};

export interface DetectInput {
  hits: readonly AccessHit[];
  limits: AttackLimits;
  allow: readonly AddressRange[];
  markers: readonly string[];
  programs?: boolean;
  suspects?: Suspects;
}

export type Suspects = ReadonlyMap<string, { failures: number; routes: ReadonlySet<string> }>;

export function suspectsOf(campaigns: readonly { sources: readonly AttackSource[]; routes: readonly AttackRoute[] }[], limits: AttackLimits, since: number): Suspects {
  const all = new Map<string, { failures: number; routes: Set<string> }>();
  for (const campaign of campaigns) {
    for (const source of campaign.sources) {
      if (source.requests < limits.loginFailures || source.lastAt < since) continue;
      const known = all.get(source.address) ?? { failures: 0, routes: new Set<string>() };
      known.failures = Math.max(known.failures, source.requests);
      for (const route of campaign.routes) known.routes.add(route.path);
      all.set(source.address, known);
    }
  }
  return all;
}

const POLLED = 10;
const CREDENTIAL_QUERY = /[?&](user(name)?|login|email|pass(word)?|pwd)=/i;
const UNWANTED: ReadonlySet<AgentKind> = new Set(['ai', 'seo', 'library', 'empty', 'other']);
const UNWANTED_PROGRAMS: ReadonlySet<AgentKind> = new Set(['ai', 'seo']);

export function attackHits(input: DetectInput): AccessHit[] {
  return input.hits.filter((hit) => !(hit.ip && inRanges(hit.ip, input.allow)) && !input.markers.some((marker) => hit.agent.includes(marker)));
}

export function detectAttacks(input: DetectInput): AttackReading[] {
  const { limits } = input;
  const hits = attackHits(input);
  if (!hits.length) return [];
  const out: AttackReading[] = [];
  const typed = hits.map((hit): TypedHit => ({ hit, type: attackTypeOf(hit) }));
  const usual = usualSizes(typed);

  const byType = new Map<AttackType, AccessHit[]>();
  const tools: AccessHit[] = [];
  for (const { hit, type } of typed) {
    if (type) byType.set(type, [...(byType.get(type) ?? []), hit]);
    if (TOOLS.test(hit.agent)) tools.push(hit);
  }
  for (const [type, own] of byType) {
    if (type === 'admin' && own.every((hit) => hit.status < 400)) continue;
    const answered = answeredFor(type, own, usual);
    if (answered.length) {
      const breach = type === 'secrets';
      out.push(reading(type, breach ? 'breach' : 'answered', 'CRIT', own, { answeredRequests: answered.length, answeredPath: shownPath(answered[0].path) }));
      continue;
    }
    const failing = type === 'sqli' || type === 'command' ? own.filter((hit) => hit.status >= 500).length : 0;
    const level = LEVEL[type as keyof typeof LEVEL];
    out.push(reading(type, failing ? 'answered' : 'attempt', failing || reaches(own.map((hit) => hit.at), level.warn) ? 'WARN' : 'INFO', own, failing ? { failing } : {}));
  }
  if (tools.length) out.push(reading('scanner', 'attempt', reaches(tools.map((hit) => hit.at), 50) ? 'WARN' : 'INFO', tools, { tool: TOOLS.exec(tools[0].agent)?.[1].toLowerCase() ?? '' }));

  const byAddress = new Map<string, AccessHit[]>();
  for (const hit of hits) if (hit.ip) byAddress.set(hit.ip, [...(byAddress.get(hit.ip) ?? []), hit]);
  const withAddress = [...byAddress.values()].reduce((sum, own) => sum + own.length, 0);
  const isHop = (address: string, own: readonly AccessHit[]) => isPrivateIp(address) && own.length >= withAddress * 0.6;

  const searching: AccessHit[] = [];
  for (const [address, own] of byAddress) {
    if (isPrivateIp(address)) continue;
    const missing = own.filter((hit) => hit.status === 404);
    if (new Set(missing.map((hit) => hit.path.split('?')[0])).size >= limits.missingRoutes && missing.length >= own.length * 0.5) searching.push(...missing);
  }
  if (searching.length) out.push(reading('discovery', 'attempt', searching.length >= limits.missingRoutes * 8 ? 'WARN' : 'INFO', searching));

  const logins = hits.filter((hit) => isLoginPath(hit.path) && hit.method !== 'OPTIONS');
  const refused = (hit: AccessHit) => hit.status === 400 || hit.status === 401 || hit.status === 403 || hit.status === 422 || hit.status === 429;
  const tries = (hit: AccessHit) => (hit.method !== 'GET' && hit.method !== 'HEAD') || CREDENTIAL_QUERY.test(hit.path);
  const signsIn = (hit: AccessHit) => hit.method === 'POST' && hit.status >= 200 && hit.status < 400;
  const forced: AccessHit[] = [];
  let through: { address: string; path: string; failures: number } | null = null;
  const loginsByAddress = new Map<string, AccessHit[]>();
  for (const hit of logins) if (hit.ip) loginsByAddress.set(hit.ip, [...(loginsByAddress.get(hit.ip) ?? []), hit]);
  for (const [address, own] of loginsByAddress) {
    if (isHop(address, byAddress.get(address) ?? [])) continue;
    const failures = own.filter(refused);
    const guesses = failures.filter(tries);
    const polled = failures.filter((hit) => !tries(hit));
    const good = own.filter(signsIn);
    const rare = good.length <= Math.max(2, own.length * 0.02);
    const guessing = reaches(guesses.map((hit) => hit.at), limits.loginFailures) || reaches(polled.map((hit) => hit.at), limits.loginFailures * POLLED);
    if (!guessing || failures.length < own.length * 0.6) {
      const earlier = input.suspects?.get(address);
      const success = earlier && rare ? good.find((hit) => earlier.routes.has(routeOf(hit.path))) : undefined;
      if (!earlier || !success) continue;
      forced.push(...guesses, success);
      through ??= { address, path: routeOf(success.path), failures: earlier.failures + guesses.length };
      continue;
    }
    forced.push(...failures);
    const last = Math.max(...failures.map((hit) => hit.at));
    const routes = new Set(guesses.map((hit) => routeOf(hit.path)));
    const success = good.find((hit) => routes.has(routeOf(hit.path)) && (rare || hit.at >= last - 60_000) && guesses.filter((guess) => guess.at <= hit.at).length >= limits.loginFailures);
    if (success && !through) through = { address, path: routeOf(success.path), failures: failures.length };
  }
  if (forced.length) out.push(reading('bruteforce', through ? 'breach' : 'attempt', through ? 'CRIT' : 'WARN', forced, through ? { address: through.address, answeredPath: through.path, failures: through.failures } : {}, true));

  const attempts = logins.filter(tries);
  const forcing = new Set(forced.map((hit) => hit.ip));
  const others = attempts.filter((hit) => refused(hit) && !(hit.ip && forcing.has(hit.ip)));
  const spread = new Set(others.map((hit) => hit.ip).filter(Boolean)).size;
  if (spread >= 10 && others.length >= attempts.length * 0.5 && reaches(others.map((hit) => hit.at), limits.spreadFailures)) out.push(reading('stuffing', 'attempt', 'WARN', others, { failures: others.length }, true));

  const flooding: AccessHit[] = [];
  for (const [address, own] of byAddress) if (!isPrivateIp(address) && peakOf(own.map((hit) => hit.at)) >= limits.floodPerMinute) flooding.push(...own);
  if (flooding.length) {
    const failing = hits.filter((hit) => hit.status >= 500).length;
    const strained = failing >= hits.length * 0.05;
    out.push(reading('flood', strained ? 'answered' : 'attempt', strained ? 'CRIT' : 'WARN', flooding, { failingShare: Math.round((failing / hits.length) * 1000) / 10 }, true));
  }

  const unwanted = input.programs ? UNWANTED_PROGRAMS : UNWANTED;
  const automated = hits.filter((hit) => !(hit.ip && isPrivateIp(hit.ip)) && unwanted.has(classifyAgent(hit.agent).kind));
  const share = Math.round((automated.length / hits.length) * 1000) / 10;
  if (automated.length >= 200 && share >= limits.botShare) out.push(reading('bots', 'attempt', 'INFO', automated, { share }, true));

  return out;
}

export interface LoginEvent {
  at: number;
  user: string;
  address: string | null;
  ok: boolean;
}

const NOBODY: Suspects = new Map();

function enteredLate(entry: LoginEvent, failures: readonly LoginEvent[], earlier: number): AttackReading {
  const address = entry.address ?? '';
  const outside = !isPrivateIp(address);
  return {
    type: 'database',
    stage: 'breach',
    severity: 'CRIT',
    requests: 1,
    firstAt: entry.at,
    lastAt: entry.at,
    peakPerMinute: 1,
    addresses: 1,
    sources: [{ address, requests: 1, agent: '', firstAt: entry.at, lastAt: entry.at }],
    routes: [],
    answers: { ok: 1, redirect: 0, refused: 0, failed: 0 },
    detail: { users: 1, user: entry.user, outside, address, failures: earlier + failures.filter((failure) => failure.address === address).length },
  };
}

export function detectDatabaseLogins(events: readonly LoginEvent[], limits: AttackLimits, allow: readonly AddressRange[], suspects: Suspects = NOBODY): AttackReading | null {
  const own = events.filter((event) => !(event.address && inRanges(event.address, allow)));
  const failures = own.filter((event) => !event.ok);
  const late = own.find((event) => event.ok && event.address !== null && suspects.has(event.address));
  if (!reaches(failures.map((event) => event.at), limits.loginFailures)) return late ? enteredLate(late, failures, suspects.get(late.address!)!.failures) : null;
  const sources = new Map<string, AttackSource>();
  const users = new Map<string, number>();
  for (const failure of failures) {
    if (failure.user) users.set(failure.user, (users.get(failure.user) ?? 0) + 1);
    if (!failure.address) continue;
    const found = sources.get(failure.address);
    if (found) Object.assign(found, { requests: found.requests + 1, firstAt: Math.min(found.firstAt, failure.at), lastAt: Math.max(found.lastAt, failure.at) });
    else sources.set(failure.address, { address: failure.address, requests: 1, agent: '', firstAt: failure.at, lastAt: failure.at });
  }
  const through = own.find((event) => event.ok && failures.filter((failure) => failure.at <= event.at && failure.address !== null && failure.address === event.address && (users.size < 4 ? failure.user === event.user : true)).length >= limits.loginFailures);
  const times = failures.map((failure) => failure.at);
  const outside = [...sources.keys()].some((address) => !isPrivateIp(address));
  const topUser = [...users.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
  return {
    type: 'database',
    stage: through ? 'breach' : 'attempt',
    severity: through || outside ? 'CRIT' : 'WARN',
    requests: failures.length,
    firstAt: Math.min(...times),
    lastAt: Math.max(...times),
    peakPerMinute: peakOf(times),
    addresses: sources.size,
    sources: [...sources.values()].sort((a, b) => b.requests - a.requests).slice(0, KEPT_SOURCES),
    routes: [],
    answers: { ok: through ? 1 : 0, redirect: 0, refused: failures.length, failed: 0 },
    detail: { users: users.size, user: topUser, outside, ...(through ? { address: through.address ?? '', failures: failures.length } : {}) },
  };
}

const PG_FAILED = /(?:password authentication|authentication|peer authentication|SCRAM[\w-]* authentication) failed for user "([^"]*)"/i;
const PG_REFUSED = /no pg_hba\.conf entry for (?:replication connection from )?host "([^"]+)", user "([^"]*)"/i;
const PG_UNKNOWN = /role "([^"]*)" does not exist/i;
const PG_OK = /connection authorized: user=(\S+)/i;
const CLIENT = /(?:host=|client=|client_addr=|\[client\]\s*|\bfrom (?:address )?)\[?(?:::ffff:)?((?:\d{1,3}\.){3}\d{1,3}|(?=[0-9a-f]*:[0-9a-f]*:)[0-9a-f:]{2,39})/i;
const CH_FAILED = /(?:Code: (?:516|193|192)\b|AUTHENTICATION_FAILED|WRONG_PASSWORD|UNKNOWN_USER|Authentication failed)/i;
const CH_USER = /(?:^|[^a-z])(?:user\s+['`"]?|user:\s*)([\w.@-]+)|\b([\w.@-]+): Authentication failed/i;
const NATS_FAILED = /(authentication error|authorization violation|user authentication)/i;
const NATS_USER = /user "([^"]*)"/i;
const ANY_ADDRESS = /(?<![\d.])((?:\d{1,3}\.){3}\d{1,3})(?![\d.])|\[(?:::ffff:)?((?:\d{1,3}\.){3}\d{1,3}|(?=[0-9a-f]*:[0-9a-f]*:)[0-9a-f:]{2,39})\]/i;
const VERSION = /\bversion:?\s+v?[\d.]+/gi;

function addressIn(text: string): string | null {
  const clean = text.replace(VERSION, '');
  const any = ANY_ADDRESS.exec(clean);
  return plainIp(CLIENT.exec(clean)?.[1] ?? any?.[1] ?? any?.[2]);
}

export function loginEvents(kind: string, lines: readonly { at: number; text: string }[]): LoginEvent[] {
  return lines.flatMap(({ at, text }): LoginEvent[] => {
    if (kind === 'postgres') {
      const refused = PG_REFUSED.exec(text);
      if (refused) return [{ at, user: refused[2], address: refused[1], ok: false }];
      const failed = PG_FAILED.exec(text) ?? PG_UNKNOWN.exec(text);
      if (failed && /FATAL|failed for user/i.test(text)) return [{ at, user: failed[1], address: addressIn(text), ok: false }];
      const ok = PG_OK.exec(text);
      return ok ? [{ at, user: ok[1], address: addressIn(text), ok: true }] : [];
    }
    if (kind === 'clickhouse') {
      if (!CH_FAILED.test(text)) return [];
      const user = CH_USER.exec(text);
      return [{ at, user: user?.[2] ?? user?.[1] ?? '', address: addressIn(text), ok: false }];
    }
    if (kind === 'nats' && NATS_FAILED.test(text)) return [{ at, user: NATS_USER.exec(text)?.[1] ?? '', address: addressIn(text), ok: false }];
    return [];
  });
}

const STRONG_ROLES = /OWNER|ADMIN|IAM_USER_MANAGER/i;
const POLICY_CHANGE = /^instance\.policy\.(login|lockout|password\.(complexity|age))\b.*\.(changed|removed)$|^org\.policy\.(login|lockout|password\.(complexity|age))\b.*\.(added|changed|removed)$/;

export function detectIdentity(events: readonly ZitadelEvent[], limits: AttackLimits, allow: readonly AddressRange[], suspects: Suspects = NOBODY): AttackReading[] {
  const out: AttackReading[] = [];
  const outsideAllowed = events.filter((event) => !inRanges(eventIp(event), allow));
  const failures = outsideAllowed.filter((event) => ['loginFailed', 'mfaFailed', 'locked'].includes(groupOfEvent(event.type)));
  const sourcesFrom = (list: readonly ZitadelEvent[]) => {
    const all = new Map<string, AttackSource>();
    for (const event of list) {
      const address = eventIp(event);
      if (!address) continue;
      const found = all.get(address);
      if (found) Object.assign(found, { requests: found.requests + 1, firstAt: Math.min(found.firstAt, event.at), lastAt: Math.max(found.lastAt, event.at) });
      else all.set(address, { address, requests: 1, agent: '', firstAt: event.at, lastAt: event.at });
    }
    return { addresses: all.size, sources: [...all.values()].sort((a, b) => b.requests - a.requests).slice(0, KEPT_SOURCES) };
  };
  const eventRoutes = (list: readonly ZitadelEvent[]) => {
    const all = new Map<string, number>();
    for (const event of list) all.set(event.type, (all.get(event.type) ?? 0) + 1);
    return [...all.entries()].sort((a, b) => b[1] - a[1]).slice(0, KEPT_ROUTES).map(([path, requests]) => ({ method: '', path, requests, answered: 0 }));
  };
  const times = (list: readonly ZitadelEvent[]) => list.map((event) => event.at);
  if (reaches(times(failures), limits.loginFailures)) {
    const users = new Set(failures.map((event) => event.aggregateId).filter(Boolean));
    const locked = failures.filter((event) => groupOfEvent(event.type) === 'locked').length;
    const through = outsideAllowed.find((event) => groupOfEvent(event.type) === 'loginOk' && failures.filter((failure) => failure.aggregateId === event.aggregateId && failure.at <= event.at).length >= limits.loginFailures);
    out.push({
      type: 'identity',
      stage: through ? 'breach' : 'attempt',
      severity: through ? 'CRIT' : 'WARN',
      requests: failures.length,
      firstAt: Math.min(...times(failures)),
      lastAt: Math.max(...times(failures)),
      peakPerMinute: peakOf(times(failures)),
      ...sourcesFrom(failures),
      routes: eventRoutes(failures),
      answers: { ok: through ? 1 : 0, redirect: 0, refused: failures.length, failed: 0 },
      detail: { users: users.size, locked, ...(through ? { failures: failures.length } : {}) },
    });
  }
  const late = out.length ? undefined : outsideAllowed.find((event) => groupOfEvent(event.type) === 'loginOk' && suspects.has(eventIp(event)));
  if (late) {
    out.push({
      type: 'identity',
      stage: 'breach',
      severity: 'CRIT',
      requests: 1,
      firstAt: late.at,
      lastAt: late.at,
      peakPerMinute: 1,
      ...sourcesFrom([late]),
      routes: eventRoutes([late]),
      answers: { ok: 1, redirect: 0, refused: 0, failed: 0 },
      detail: { users: 1, locked: 0, failures: suspects.get(eventIp(late))!.failures },
    });
  }
  const risen = outsideAllowed.filter((event) => {
    if (POLICY_CHANGE.test(event.type)) return true;
    if (event.type === 'instance.member.added' || event.type === 'instance.member.changed' || event.type === 'user.impersonated') return true;
    if (event.type !== 'org.member.added' && event.type !== 'org.member.changed') return false;
    const roles = (event.payload as { roles?: unknown } | null)?.roles;
    return Array.isArray(roles) && roles.some((role) => STRONG_ROLES.test(String(role)));
  });
  if (risen.length) {
    out.push({
      type: 'privilege',
      stage: 'answered',
      severity: risen.some((event) => event.type.startsWith('instance.member.')) ? 'CRIT' : 'WARN',
      requests: risen.length,
      firstAt: Math.min(...times(risen)),
      lastAt: Math.max(...times(risen)),
      peakPerMinute: peakOf(times(risen)),
      ...sourcesFrom(risen),
      routes: eventRoutes(risen),
      answers: { ok: risen.length, redirect: 0, refused: 0, failed: 0 },
      detail: { editors: new Set(risen.map((event) => event.editorId).filter(Boolean)).size, editor: risen[0].editorName || risen[0].editorId },
    });
  }
  return out;
}

export function findingOf(type: AttackType, stage: AttackStage): string {
  return stage === 'breach' ? 'security.attack.breach' : `security.attack.${ATTACK_GROUP[type]}`;
}
