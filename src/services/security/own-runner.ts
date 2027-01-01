import { Resolver } from 'node:dns/promises';
import type { Assertion } from '@/core/checks/model';
import { fillTemplate, readPath, textOf } from '@/core/checks/model';
import { describeError } from '@/core/format/errors';
import { isAwsHost, isAzureHost } from '@/core/hosts/target';
import { maskConfig } from '@/core/proxies/config';
import type { ClickHouseConfig, NatsConfig, PostgresConfig, RedisConfig } from '@/core/resources/kinds';
import type { CheckOutcome } from '@/core/security/checks';
import type { Template, TemplateBlock, TemplateRequest } from '@/core/security/nuclei';
import { answerVariables, blockMatches, extracted, readTemplate, templatePlaces } from '@/core/security/nuclei';
import type { OwnCheck, OwnSpecs, OwnVerdict, Seen } from '@/core/security/own-checks';
import { compare, judge, ownOutcome, ownUnread } from '@/core/security/own-checks';
import { chQuery, clickhouseAccess } from '@/services/clickhouse/client';
import { describeCloud } from '@/services/cloud/describe';
import { containersOf, dockerGet } from '@/services/docker/engine';
import { cloudRunResource } from '@/services/gcp/run';
import type { Reachable } from '@/services/hosts/access';
import { workloadOf } from '@/services/kubernetes/api';
import { dial } from '@/services/net/dial';
import type { HttpResult } from '@/services/net/http';
import { httpCall } from '@/services/net/http';
import { pgReadOnly, postgresAccess } from '@/services/postgres/client';
import { proxyConfigReadable, readProxyConfig } from '@/services/proxies/config';
import { RespError, redisCommands } from '@/services/redis/client';
import { REDIS_READ_COMMANDS, readOnlySql, redisWords } from '@/services/tests/protocol';
import { scanAgent } from './context';
import { storeAddress } from './gather';
import { siteTls, sitesOf } from './site-reads';

const CALL_MS = 15_000;
const SITES_MOST = 10;
const REDIRECTS_MOST = 5;
const REDIRECTS: readonly number[] = [301, 302, 303, 307, 308];
const DAY_MS = 86_400_000;

export interface OwnRun {
  marker: string;
  now: number;
  secrets: Record<string, string>;
}

class NotHere extends Error {}

const shown = (value: string) => maskConfig(value).slice(0, 400);

function addressesOf(target: Reachable): string[] {
  const urls = target.kind === 'nats' ? [(target.config as NatsConfig).monitorUrl] : sitesOf(target);
  if (!urls.filter(Boolean).length) throw new NotHere('noAddress');
  return urls.filter(Boolean).slice(0, SITES_MOST);
}

const headerOf = (headers: HttpResult['headers'], name: string): string | undefined => {
  const value = headers[name.toLowerCase()];
  return Array.isArray(value) ? value.join(', ') : value;
};

async function called(url: string, init: { method: string; headers: Record<string, string>; redirects: number }, target: Reachable, run: OwnRun): Promise<{ answer: HttpResult; url: string }> {
  let place = url;
  const home = new URL(url).hostname;
  for (let step = 0; ; step += 1) {
    const answer = await httpCall(place, { method: init.method, headers: { 'user-agent': scanAgent(run), accept: '*/*', ...init.headers }, tls: siteTls(target), timeoutMs: CALL_MS, maxBytes: 2 * 1024 * 1024, cut: true });
    const next = headerOf(answer.headers, 'location');
    if (step >= init.redirects || !next || !REDIRECTS.includes(answer.status)) return { answer, url: place };
    const moved = new URL(next, place);
    if (moved.hostname !== home) return { answer, url: place };
    place = moved.toString();
  }
}

function seenIn(answer: HttpResult, now: number): (condition: Assertion) => Seen {
  let parsed: { ok: boolean; value: unknown } | null = null;
  const json = () => {
    if (!parsed) {
      try {
        parsed = { ok: true, value: JSON.parse(answer.body) };
      } catch {
        parsed = { ok: false, value: undefined };
      }
    }
    return parsed;
  };
  return (condition) => {
    switch (condition.target) {
      case 'status':
        return { found: true, value: answer.status };
      case 'latency':
        return { found: true, value: Math.round(answer.latencyMs) };
      case 'body':
        return { found: true, value: answer.body };
      case 'json': {
        const whole = json();
        return whole.ok ? readPath(whole.value, condition.path) : { found: false, value: undefined };
      }
      case 'header': {
        const value = headerOf(answer.headers, condition.path);
        return { found: value !== undefined, value };
      }
      case 'certDays':
        return answer.certificate ? { found: true, value: Math.floor((answer.certificate.validTo - now) / DAY_MS) } : { found: false, value: undefined };
      default:
        return { found: false, value: undefined };
    }
  };
}

async function http(spec: OwnSpecs['http'], target: Reachable, run: OwnRun): Promise<OwnVerdict> {
  const seen: string[] = [];
  let last: OwnVerdict = { ok: true, evidence: {} };
  for (const site of addressesOf(target)) {
    const url = new URL(spec.path || '/', site).toString();
    if (new URL(url).origin !== new URL(site).origin) throw new Error('security.own.error.path');
    const headers = Object.fromEntries(spec.headers.map((header) => [header.name.toLowerCase(), fillTemplate(header.value, {}, run.secrets, run.now)]));
    const { answer, url: ended } = await called(url, { method: spec.method, headers, redirects: spec.follow ? REDIRECTS_MOST : 0 }, target, run);
    seen.push(`${spec.method} ${ended} → ${answer.status}`);
    last = judge(spec.conditions, spec.holds, seenIn(answer, run.now));
    if (!last.ok) return { ...last, evidence: { address: ended, ...last.evidence } };
  }
  return { ok: true, evidence: { requests: seen, ...last.evidence } };
}

async function answered(request: TemplateRequest, site: string, target: Reachable, run: OwnRun) {
  const place = (value: string) => templatePlaces(value, site, run.marker);
  const url = place(request.path);
  if (!URL.canParse(url)) throw new Error('security.own.error.path');
  if (new URL(url).hostname !== new URL(site).hostname) throw new Error('security.own.error.foreign');
  const headers = Object.fromEntries(Object.entries(request.headers).map(([name, value]) => [name, place(value)]));
  return called(url, { method: request.method, headers, redirects: request.redirects }, target, run);
}

interface TemplateHit {
  url: string;
  names: string[];
  shown: string[];
}

async function blockHit(block: TemplateBlock, carried: Record<string, string>, site: string, target: Reachable, run: OwnRun, asked: string[]): Promise<TemplateHit | null> {
  let numbered: Record<string, string | number> = {};
  for (const [index, request] of block.requests.entries()) {
    const { answer, url } = await answered(request, site, target, run);
    asked.push(`${request.method} ${url} → ${answer.status}`);
    const own = answerVariables({ status: answer.status, headers: answer.headers, body: answer.body, ms: answer.latencyMs });
    numbered = { ...numbered, ...Object.fromEntries(Object.entries(own).map(([name, value]) => [`${name}_${index + 1}`, value])) };
    const variables = { ...carried, ...numbered, ...own };
    const read = extracted(block, variables);
    Object.assign(carried, read.variables);
    if (block.together && index < block.requests.length - 1) continue;
    const { hit, names } = blockMatches(block, { ...variables, ...read.variables });
    if (hit) return { url, names, shown: read.shown };
  }
  return null;
}

async function templateHit(template: Template, site: string, target: Reachable, run: OwnRun, asked: string[]): Promise<TemplateHit | null> {
  const carried: Record<string, string> = {};
  let last: TemplateHit | null = null;
  for (const block of template.blocks) {
    last = await blockHit(block, carried, site, target, run, asked);
    if (last && !template.chained) return last;
    if (!last && template.chained) return null;
  }
  return last;
}

async function template(spec: OwnSpecs['template'], target: Reachable, run: OwnRun): Promise<OwnVerdict> {
  const asked: string[] = [];
  for (const site of addressesOf(target)) {
    const read = readTemplate(spec.source, (value) => templatePlaces(value, site, run.marker));
    if ('error' in read) throw new Error(read.error);
    const hit = await templateHit(read, site, target, run, asked);
    if (hit) {
      return {
        ok: false,
        params: { problem: 'msg:security.own.matched', subject: hit.url, template: read.id, seen: hit.names.join(', ') || hit.shown.map(shown).join(', ') || '—' },
        evidence: { address: hit.url, ...(hit.names.length ? { matched: hit.names } : {}), ...(hit.shown.length ? { found: hit.shown.map(shown) } : {}), requests: asked.slice(-20) },
      };
    }
  }
  return { ok: true, evidence: { requests: asked.slice(0, 40) } };
}

async function rowsOf(statement: string, target: Reachable): Promise<Record<string, unknown>[]> {
  const sql = readOnlySql(statement);
  if (target.kind === 'postgres') {
    const access = postgresAccess(target.config as PostgresConfig, target.secret as { password?: string; key?: string });
    return (await pgReadOnly(access, sql, { limit: 100, timeoutMs: CALL_MS, cursor: /^(SELECT|WITH)\b/i.test(sql) })).rows as Record<string, unknown>[];
  }
  return (await chQuery<Record<string, unknown>>(clickhouseAccess(target.config as ClickHouseConfig, target.secret), sql, { timeoutMs: CALL_MS, maxBytes: 1024 * 1024 })).rows;
}

async function sql(spec: OwnSpecs['sql'], target: Reachable): Promise<OwnVerdict> {
  const rows = await rowsOf(spec.statement, target);
  const sample = rows.slice(0, 20).map((row) => shown(Object.entries(row).map(([name, value]) => `${name}: ${textOf(value)}`).join(', ')));
  if (spec.expect === 'value') {
    const first = rows[0] ? Object.values(rows[0])[0] : undefined;
    return compare(Object.keys(rows[0] ?? {})[0] ?? 'value', spec, { found: rows.length > 0, value: first });
  }
  const good = spec.expect === 'empty' ? rows.length === 0 : rows.length > 0;
  if (good) return { ok: true, evidence: { rows: rows.length } };
  if (spec.expect === 'rows') return { ok: false, params: { problem: 'msg:security.own.noRows' }, evidence: { rows: 0 } };
  return { ok: false, params: { problem: 'msg:security.own.hasRows', count: rows.length, seen: sample[0] ?? '' }, evidence: { rows: rows.length, sample } };
}

async function redis(spec: OwnSpecs['redis'], target: Reachable): Promise<OwnVerdict> {
  const words = redisWords(spec.command);
  const name = (words[0] ?? '').toUpperCase();
  const reading = REDIS_READ_COMMANDS.includes(name) || (name === 'CONFIG' && words[1]?.toUpperCase() === 'GET') || (name === 'ACL' && ['LIST', 'USERS', 'WHOAMI', 'GETUSER'].includes(words[1]?.toUpperCase() ?? ''));
  if (!reading) throw new Error('security.own.error.command');
  const { replies } = await redisCommands({ ...(target.config as RedisConfig), timeoutMs: CALL_MS }, target.secret as { password?: string; key?: string }, [words]);
  const reply = replies[0];
  if (reply instanceof RespError) throw new Error(reply.message);
  const value = name === 'CONFIG' && Array.isArray(reply) && reply.length === 2 ? reply[1] : reply;
  return compare(words.join(' ').slice(0, 120), spec, { found: value !== null && value !== undefined, value: shown(textOf(value)) });
}

async function settingsOf(target: Reachable): Promise<unknown> {
  if (target.docker) {
    const containers = await containersOf(target.docker, target.platformSecret);
    const container = containers.find((item) => item.State === 'running') ?? containers[0];
    if (!container) throw new NotHere('noHost');
    return dockerGet<unknown>(target.docker, target.platformSecret, `/containers/${encodeURIComponent(container.Id)}/json`);
  }
  if (target.kube) return workloadOf(target.kube, target.platformSecret);
  const { host } = target;
  if (host.type === 'cloud_run_service' || host.type === 'cloud_run_worker_pool') return cloudRunResource(target.credentialId, host, host.type === 'cloud_run_service' ? 'service' : 'workerPool');
  if (isAwsHost(host) || isAzureHost(host) || host.type === 'cloud_sql') return describeCloud(target.credentialId, host);
  throw new NotHere('noHost');
}

async function container(spec: OwnSpecs['container'], target: Reachable): Promise<OwnVerdict> {
  const seen = readPath(await settingsOf(target), spec.path);
  const value = seen.found && typeof seen.value === 'object' ? shown(JSON.stringify(seen.value, null, 1)) : typeof seen.value === 'string' ? shown(seen.value) : seen.value;
  return compare(spec.path, spec, { found: seen.found, value });
}

async function config(spec: OwnSpecs['config'], target: Reachable): Promise<OwnVerdict> {
  if (!proxyConfigReadable(target)) throw new NotHere('noConfig');
  const { files } = await readProxyConfig(target);
  const pattern = new RegExp(spec.pattern, spec.ignoreCase ? 'i' : '');
  const places = files.filter((file) => !file.hidden).flatMap((file) => file.text.split('\n').flatMap((line, index) => (pattern.test(line) ? [`${file.path}:${index + 1}  ${line.trim().slice(0, 200)}`] : [])));
  const good = spec.expect === 'found' ? places.length > 0 : places.length === 0;
  const evidence = { files: files.length, ...(places.length ? { matches: places.slice(0, 40) } : {}) };
  if (good) return { ok: true, evidence };
  if (spec.expect === 'found') return { ok: false, params: { problem: 'msg:security.own.notWritten', value: spec.pattern }, evidence };
  return { ok: false, params: { problem: 'msg:security.own.written', value: spec.pattern, count: places.length, seen: places[0] }, evidence };
}

function answersAt(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = dial({ host, port });
    const done = (value: boolean) => {
      clearTimeout(timer);
      socket.destroy();
      resolve(value);
    };
    const timer = setTimeout(() => done(false), 5_000);
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

async function port(spec: OwnSpecs['port'], target: Reachable): Promise<OwnVerdict> {
  const store = storeAddress(target);
  const urls = store ? [store.url] : addressesOf(target);
  const hosts = [...new Set(urls.map((url) => new URL(url).hostname.replace(/^\[|\]$/g, '')))].filter(Boolean);
  if (!hosts.length) throw new NotHere('noAddress');
  const seen = await Promise.all(hosts.map(async (host) => ({ host, open: await answersAt(host, spec.port) })));
  const wrong = seen.find((item) => item.open !== (spec.expect === 'open'));
  const evidence = { ports: seen.map((item) => `${item.host}:${spec.port} ${item.open ? 'open' : 'closed'}`) };
  if (!wrong) return { ok: true, evidence };
  return { ok: false, params: { problem: wrong.open ? 'msg:security.own.portOpen' : 'msg:security.own.portClosed', subject: `${wrong.host}:${spec.port}` }, evidence };
}

async function records(spec: OwnSpecs['dns']): Promise<string[]> {
  const resolver = new Resolver({ timeout: 5_000, tries: 2 });
  try {
    switch (spec.type) {
      case 'A':
        return await resolver.resolve4(spec.name);
      case 'AAAA':
        return await resolver.resolve6(spec.name);
      case 'CNAME':
        return await resolver.resolveCname(spec.name);
      case 'NS':
        return await resolver.resolveNs(spec.name);
      case 'MX':
        return (await resolver.resolveMx(spec.name)).map((record) => `${record.priority} ${record.exchange}`);
      default:
        return (await resolver.resolveTxt(spec.name)).map((parts) => parts.join(''));
    }
  } catch (error) {
    if (['ENODATA', 'ENOTFOUND'].includes((error as NodeJS.ErrnoException).code ?? '')) return [];
    throw error;
  }
}

async function dns(spec: OwnSpecs['dns']): Promise<OwnVerdict> {
  const answers = await records(spec);
  const verdict = judge(spec.conditions, spec.holds, (condition) => (condition.target === 'count' ? { found: true, value: answers.length } : { found: answers.length > 0, value: answers.join('\n') }));
  return { ...verdict, evidence: { name: `${spec.type} ${spec.name}`, answers: answers.slice(0, 20), ...verdict.evidence } };
}

function verdictOf(check: OwnCheck, target: Reachable | null, run: OwnRun): Promise<OwnVerdict> {
  if (check.kind === 'dns') return dns(check.spec as OwnSpecs['dns']);
  if (!target) throw new NotHere('noAddress');
  switch (check.kind) {
    case 'http':
      return http(check.spec as OwnSpecs['http'], target, run);
    case 'template':
      return template(check.spec as OwnSpecs['template'], target, run);
    case 'sql':
      return sql(check.spec as OwnSpecs['sql'], target);
    case 'redis':
      return redis(check.spec as OwnSpecs['redis'], target);
    case 'container':
      return container(check.spec as OwnSpecs['container'], target);
    case 'config':
      return config(check.spec as OwnSpecs['config'], target);
    case 'port':
      return port(check.spec as OwnSpecs['port'], target);
  }
}

/** Runs one check the team wrote; it only reads, and only from the project's own resource. */
export async function runOwnCheck(check: OwnCheck, target: Reachable | null, run: OwnRun): Promise<CheckOutcome> {
  try {
    return ownOutcome(check, await verdictOf(check, target, run));
  } catch (error) {
    if (error instanceof NotHere) return ownUnread(check, error.message, 'skip');
    return ownUnread(check, describeError(error));
  }
}
