import { describeError } from '@/core/format/errors';
import type { ApiConfig, ProxyConfig, WebappConfig, ZitadelConfig } from '@/core/resources/kinds';
import { isHttpAddress } from '@/core/resources/kinds';
import type { InputHit } from '@/core/security/inputs';
import { inputHit, inputProbes } from '@/core/security/inputs';
import type { PageFindings } from '@/core/security/pages';
import { isHtml, ownScripts, pageFindings } from '@/core/security/pages';
import type { CipherClass, CipherFacts, ProbeFound, SiteFacts } from '@/core/security/sites';
import { CIPHER_CLASSES, FOREIGN_ORIGIN, PROBE_BYTES, SITE_PROBES } from '@/core/security/sites';
import type { Reachable } from '@/services/hosts/access';
import { dialTls } from '@/services/net/dial';
import type { HttpResult, TlsMaterial } from '@/services/net/http';
import { httpCall } from '@/services/net/http';
import { inBatches } from '@/services/webapps/read';
import type { GatherContext } from './context';
import { outsideOf, scanAgent } from './context';

const SITES_AT_ONCE = 3;
const PROBES_AT_ONCE = 4;

export function sitesOf(target: Pick<Reachable, 'kind' | 'config'>): string[] {
  switch (target.kind) {
    case 'webapp':
      return [(target.config as WebappConfig).url || (target.config as WebappConfig).health.target].filter((url) => isHttpAddress(url));
    case 'proxy':
      return (target.config as ProxyConfig).sites.map((site) => site.url).filter((url) => isHttpAddress(url)).slice(0, 10);
    case 'api':
      return [(target.config as ApiConfig).health.target].filter((url) => isHttpAddress(url));
    case 'zitadel':
      return [(target.config as ZitadelConfig).url];
    case 'endpoint': {
      const url = (target.config as { target: string }).target;
      return isHttpAddress(url) ? [url] : [];
    }
    default:
      return [];
  }
}

export function siteTls(target: Reachable): TlsMaterial {
  const config = target.config as { siteTls?: { ca?: string; cert?: string; serverName?: string; insecure?: boolean }; tls?: { ca?: string; cert?: string; serverName?: string; insecure?: boolean }; health?: { tls?: { ca?: string; cert?: string; serverName?: string; insecure?: boolean } } };
  const tls = config.siteTls ?? config.health?.tls ?? config.tls ?? {};
  return { ca: tls.ca, cert: tls.cert, serverName: tls.serverName, insecure: true, key: target.secret.healthKey ?? target.secret.key };
}

type Handshake = Parameters<typeof dialTls>[1];

function accepts(url: string, options: Handshake): Promise<boolean | null> {
  const place = new URL(url);
  const port = Number(place.port) || 443;
  const host = place.hostname.replace(/^\[|\]$/g, '');
  return new Promise<boolean | null>((resolve) => {
    let settled = false;
    let socket: ReturnType<typeof dialTls> | null = null;
    const done = (value: boolean | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket?.destroy();
      resolve(value);
    };
    const timer = setTimeout(() => done(null), 6_000);
    try {
      socket = dialTls({ host, port }, { servername: /^[\d.:]+$/.test(host) ? undefined : host, rejectUnauthorized: false, ...options });
    } catch {
      done(null);
      return;
    }
    socket.once('secureConnect', () => done(true));
    socket.once('error', (error: NodeJS.ErrnoException) => done(/^(ECONN|ENOTFOUND|EAI|ETIMEDOUT|EHOST)/.test(error.code ?? '') ? null : false));
  });
}

async function oldProtocols(url: string): Promise<string[] | null> {
  const [one, two] = await Promise.all((['TLSv1', 'TLSv1.1'] as const).map((version) => accepts(url, { minVersion: version, maxVersion: version, ciphers: 'DEFAULT:@SECLEVEL=0' })));
  return one === null && two === null ? null : [...(one ? ['TLS 1.0'] : []), ...(two ? ['TLS 1.1'] : [])];
}

async function cipherFacts(url: string): Promise<CipherFacts | null> {
  const classes = Object.keys(CIPHER_CLASSES) as CipherClass[];
  const [modern, ...answers] = await Promise.all([accepts(url, { minVersion: 'TLSv1.3' }), ...classes.map((name) => accepts(url, { minVersion: 'TLSv1', maxVersion: 'TLSv1.2', ciphers: `${CIPHER_CLASSES[name].ciphers}:@SECLEVEL=0` }))]);
  if (modern === null && answers.every((answer) => answer === null)) return null;
  return { accepted: classes.filter((_name, index) => answers[index] === true), modern };
}

async function plainAnswer(url: string, agent: string): Promise<SiteFacts['plain']> {
  const place = new URL(url);
  if (place.port && place.port !== '443') return null;
  try {
    const answer = await httpCall(`http://${place.hostname}${place.pathname}`, { headers: { 'user-agent': agent }, timeoutMs: 5_000, maxBytes: 4_096, cut: true });
    return { status: answer.status, location: String(answer.headers.location ?? '') };
  } catch {
    return 'closed';
  }
}

async function probesOf(url: string, target: Reachable, context: GatherContext): Promise<SiteFacts['probes']> {
  const probes = SITE_PROBES.filter((probe) => context.chosen.has(probe.check));
  if (!probes.length) return null;
  const { origin } = new URL(url);
  const tls = siteTls(target);
  const found: ProbeFound[] = [];
  let failures = 0;
  await inBatches(probes, PROBES_AT_ONCE, async (probe) => {
    try {
      const answer = await httpCall(`${origin}${probe.path}`, { method: probe.method, headers: { 'user-agent': scanAgent(context), accept: '*/*' }, tls, timeoutMs: 6_000, maxBytes: PROBE_BYTES, cut: true });
      if (probe.hit({ status: answer.status, headers: answer.headers, body: answer.body })) found.push({ id: probe.id, check: probe.check, path: probe.path, severity: probe.severity });
    } catch {
      failures += 1;
    }
  });
  return { found, asked: probes.length, failed: failures };
}

async function inputsOf(url: string, target: Reachable, context: GatherContext, before: string, queries: PageFindings['queries']): Promise<SiteFacts['inputs']> {
  const probes = inputProbes(queries, context.marker).filter((probe) => context.chosen.has(probe.check));
  if (!probes.length) return null;
  const { origin } = new URL(url);
  const tls = siteTls(target);
  const found: InputHit[] = [];
  let failures = 0;
  await inBatches(probes, PROBES_AT_ONCE, async (probe) => {
    try {
      const answer = await httpCall(origin, { rawPath: probe.path, headers: { 'user-agent': scanAgent(context), accept: 'text/html, */*', ...probe.headers }, tls, timeoutMs: 6_000, maxBytes: 256 * 1024, cut: true });
      const hit = inputHit(probe, { status: answer.status, headers: answer.headers, body: answer.body }, context.marker, before);
      if (hit) found.push(hit);
    } catch {
      failures += 1;
    }
  });
  return { found, asked: probes.length, failed: failures };
}

const PAGE_BYTES = 2 * 1024 * 1024;
const SCRIPTS_READ = 25;
const SCRIPT_CHECKS = ['security.web.leak', 'security.web.libraries', 'security.web.internal', 'security.web.jwt'];

async function pageOf(url: string, answer: HttpResult, target: Reachable, context: GatherContext): Promise<PageFindings> {
  const tls = siteTls(target);
  const wanted = SCRIPT_CHECKS.some((key) => context.chosen.has(key)) && isHtml(answer.headers, answer.body) ? ownScripts(answer.body, url, SCRIPTS_READ) : [];
  const scripts = await inBatches(wanted, PROBES_AT_ONCE, (address) =>
    httpCall(address, { headers: { 'user-agent': scanAgent(context), accept: '*/*' }, tls, timeoutMs: 8_000, maxBytes: 1_500_000, cut: true })
      .then((script) => ({ url: address, body: script.status === 200 ? script.body : null }))
      .catch(() => ({ url: address, body: null })),
  );
  return pageFindings({ url, headers: answer.headers, body: answer.body, scripts, now: context.now });
}

function unread(url: string, outside: boolean | null, error: string): SiteFacts {
  return { url, outside, error: error.slice(0, 300), status: null, headers: {}, plain: null, oldProtocols: null, probes: null, ciphers: null, page: null, inputs: null };
}

async function readSite(url: string, target: Reachable, context: GatherContext): Promise<SiteFacts> {
  const agent = scanAgent(context);
  const tls = siteTls(target);
  const outside = await outsideOf(url);
  const deep = context.depth === 'deep' && target.kind !== 'endpoint';
  const open = (address: string) => httpCall(address, { headers: { 'user-agent': agent, origin: FOREIGN_ORIGIN, accept: 'text/html, */*' }, tls, timeoutMs: 10_000, maxBytes: PAGE_BYTES, cut: true });
  let current = url;
  try {
    let answer = await open(current);
    for (let hop = 0; hop < 3 && answer.status >= 300 && answer.status < 400 && answer.headers.location; hop += 1) {
      const next = new URL(String(answer.headers.location), current);
      if (next.hostname !== new URL(current).hostname) break;
      current = next.toString();
      answer = await open(current);
    }
    const secure = current.startsWith('https:');
    const page = await pageOf(current, answer, target, context);
    const [plain, protocols, ciphers] = await Promise.all([
      secure && context.chosen.has('security.web.https') ? plainAnswer(current, agent) : null,
      secure && context.chosen.has('security.web.tls') ? oldProtocols(current) : null,
      secure && context.chosen.has('security.tls.ciphers') ? cipherFacts(current) : null,
    ]);
    const probes = deep ? await probesOf(current, target, context) : null;
    const inputs = deep ? await inputsOf(current, target, context, answer.body, page.queries) : null;
    return { url: current, outside, error: null, status: answer.status, headers: answer.headers, plain, oldProtocols: protocols, probes, ciphers, page, inputs };
  } catch (error) {
    return unread(url, outside, describeError(error));
  }
}

export async function readSites(target: Reachable, context: GatherContext): Promise<SiteFacts[]> {
  return inBatches(sitesOf(target), SITES_AT_ONCE, (url) => readSite(url, target, context));
}
