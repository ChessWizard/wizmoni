import { Resolver } from 'node:dns/promises';
import { connect as tcpConnect } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import type { Assertion, AssertionOutcome, CheckConfig, CheckResult, DnsCheck, HttpCheck, HttpStep, StepResult, TcpCheck } from '@/core/checks/model';
import { evaluateAssertion, fillTemplate, readPath, stepError, summarise, textOf } from '@/core/checks/model';
import { statusMatches } from '@/core/endpoints/derive';
import { describeError } from '@/core/format/errors';
import { httpCall } from '@/services/net/http';

const REDIRECTS = [301, 302, 303, 307, 308];
const MAX_REDIRECTS = 5;
const DAY_MS = 86_400_000;

function headerValue(headers: Record<string, string | string[] | undefined>, name: string): string | undefined {
  const value = headers[name.toLowerCase()];
  return Array.isArray(value) ? value.join(', ') : value;
}

function parseJson(text: string): { ok: boolean; value: unknown } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, value: undefined };
  }
}

async function httpStep(step: HttpStep, index: number, context: { variables: Record<string, string>; secrets: Record<string, string>; insecure: boolean; timeoutMs: number; now: number }): Promise<StepResult> {
  const name = step.name || `#${index + 1}`;
  const fill = (text: string) => fillTemplate(text, context.variables, context.secrets, context.now);
  let url = fill(step.url);
  let method: string = step.method;
  let body: string | undefined = step.body ? fill(step.body) : undefined;
  const headers = Object.fromEntries(step.headers.map((header) => [header.name.toLowerCase(), fill(header.value)]));
  if (body && !headers['content-type']) headers['content-type'] = /^\s*[[{]/.test(body) ? 'application/json' : 'text/plain';
  const target = `${method} ${url}`;
  try {
    let elapsed = 0;
    let redirects = 0;
    for (;;) {
      const result = await httpCall(url, { method, headers, body, tls: { insecure: context.insecure }, timeoutMs: context.timeoutMs, maxBytes: 2 * 1024 * 1024 });
      elapsed += result.latencyMs;
      const location = headerValue(result.headers, 'location');
      if (step.followRedirects && REDIRECTS.includes(result.status) && location && redirects < MAX_REDIRECTS) {
        url = new URL(location, url).toString();
        redirects += 1;
        if (result.status === 303 || ((result.status === 301 || result.status === 302) && method === 'POST')) {
          method = 'GET';
          body = undefined;
          delete headers['content-type'];
        }
        continue;
      }
      let json: { ok: boolean; value: unknown } | null = null;
      const jsonOf = () => (json ??= parseJson(result.body));
      const outcomes: AssertionOutcome[] = [];
      const assertions: Assertion[] = step.assertions.length ? step.assertions : [{ target: 'status', path: '', op: 'matches', value: '' }];
      for (const assertion of assertions) {
        if (assertion.target === 'status' && assertion.op === 'matches' && assertion.value === '') {
          outcomes.push({ label: 'status 200-399', ok: statusMatches('200-399', result.status), actual: String(result.status) });
          continue;
        }
        switch (assertion.target) {
          case 'status':
            if (assertion.op === 'equals' && /[-,]/.test(assertion.value)) {
              outcomes.push({ label: `status in ${assertion.value}`, ok: statusMatches(assertion.value, result.status), actual: String(result.status) });
            } else outcomes.push(evaluateAssertion(assertion, true, result.status));
            break;
          case 'latency':
            outcomes.push(evaluateAssertion(assertion, true, Math.round(elapsed)));
            break;
          case 'body':
            outcomes.push(evaluateAssertion(assertion, true, result.body));
            break;
          case 'json': {
            const parsed = jsonOf();
            const read = parsed.ok ? readPath(parsed.value, assertion.path) : { found: false, value: undefined };
            outcomes.push(evaluateAssertion(assertion, read.found, read.value));
            break;
          }
          case 'header': {
            const value = headerValue(result.headers, assertion.path);
            outcomes.push(evaluateAssertion(assertion, value !== undefined, value));
            break;
          }
          case 'certDays': {
            const days = result.certificate ? Math.floor((result.certificate.validTo - Date.now()) / DAY_MS) : null;
            outcomes.push(evaluateAssertion(assertion, days !== null, days));
            break;
          }
          default:
            outcomes.push({ label: `${assertion.target}`, ok: false, actual: 'not available for HTTP' });
        }
      }
      const extracted: string[] = [];
      for (const rule of step.extract) {
        let value: string | undefined;
        if (rule.from === 'json') {
          const parsed = jsonOf();
          const read = parsed.ok ? readPath(parsed.value, rule.path) : { found: false, value: undefined };
          value = read.found ? textOf(read.value) : undefined;
        } else if (rule.from === 'header') value = headerValue(result.headers, rule.path);
        else if (rule.path) {
          try {
            const match = new RegExp(rule.path).exec(result.body);
            value = match ? (match[1] ?? match[0]) : undefined;
          } catch {
            value = undefined;
          }
        } else value = result.body.slice(0, 500);
        if (value === undefined) {
          outcomes.push({ label: `extract ${rule.name}`, ok: false, actual: '(missing)' });
        } else {
          context.variables[rule.name] = value;
          extracted.push(rule.name);
        }
      }
      const error = stepError(outcomes);
      return { name, target, ok: error === null, latencyMs: Math.round(elapsed), status: result.status, error, assertions: outcomes, extracted };
    }
  } catch (error) {
    return { name, target, ok: false, latencyMs: null, status: null, error: describeError(error), assertions: [], extracted: [] };
  }
}

async function runHttp(config: HttpCheck, secrets: Record<string, string>, timeoutMs: number): Promise<StepResult[]> {
  const context = { variables: {} as Record<string, string>, secrets, insecure: config.insecure, timeoutMs, now: Date.now() };
  const steps: StepResult[] = [];
  for (const [index, step] of config.steps.entries()) {
    const result = await httpStep(step, index, context);
    steps.push(result);
    if (!result.ok) break;
  }
  return steps;
}

function connectOnce(config: TcpCheck, timeoutMs: number): Promise<{ latencyMs: number; validTo: number | null }> {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const host = config.host.replace(/^\[|\]$/g, '');
    const socket = config.tls
      ? tlsConnect({ host, port: config.port, servername: config.serverName || (/^[\d.:]+$/.test(host) ? undefined : host), rejectUnauthorized: !config.insecure })
      : tcpConnect({ host, port: config.port });
    let settled = false;
    const finish = (error: Error | null) => {
      if (settled) return;
      settled = true;
      const latencyMs = Math.round(performance.now() - started);
      let validTo: number | null = null;
      if (!error && config.tls && 'getPeerCertificate' in socket) {
        const certificate = socket.getPeerCertificate();
        validTo = certificate?.valid_to ? Date.parse(certificate.valid_to) : null;
      }
      socket.destroy();
      if (error) reject(error);
      else resolve({ latencyMs, validTo });
    };
    socket.setTimeout(timeoutMs, () => finish(new Error(`No connection to ${config.host}:${config.port} within ${timeoutMs} ms.`)));
    socket.once(config.tls ? 'secureConnect' : 'connect', () => finish(null));
    socket.once('error', (error) => finish(error));
  });
}

async function runTcp(config: TcpCheck, timeoutMs: number): Promise<StepResult[]> {
  const target = `${config.tls ? 'tls' : 'tcp'}://${config.host}:${config.port}`;
  try {
    const result = await connectOnce(config, timeoutMs);
    const outcomes = config.assertions.map((assertion) =>
      assertion.target === 'certDays'
        ? evaluateAssertion(assertion, result.validTo !== null, result.validTo === null ? null : Math.floor((result.validTo - Date.now()) / DAY_MS))
        : evaluateAssertion(assertion, true, result.latencyMs),
    );
    const error = stepError(outcomes);
    return [{ name: 'connect', target, ok: error === null, latencyMs: result.latencyMs, status: null, error, assertions: outcomes, extracted: [] }];
  } catch (error) {
    return [{ name: 'connect', target, ok: false, latencyMs: null, status: null, error: describeError(error), assertions: [], extracted: [] }];
  }
}

async function resolveRecords(config: DnsCheck, timeoutMs: number): Promise<string[]> {
  const resolver = new Resolver({ timeout: timeoutMs, tries: 2 });
  if (config.server) resolver.setServers([config.server]);
  switch (config.type) {
    case 'A':
      return resolver.resolve4(config.name);
    case 'AAAA':
      return resolver.resolve6(config.name);
    case 'CNAME':
      return resolver.resolveCname(config.name);
    case 'NS':
      return resolver.resolveNs(config.name);
    case 'MX':
      return (await resolver.resolveMx(config.name)).map((record) => `${record.priority} ${record.exchange}`);
    case 'TXT':
      return (await resolver.resolveTxt(config.name)).map((parts) => parts.join(''));
  }
}

async function runDns(config: DnsCheck, timeoutMs: number): Promise<StepResult[]> {
  const target = `${config.type} ${config.name}${config.server ? ` @${config.server}` : ''}`;
  const started = performance.now();
  try {
    const records = await resolveRecords(config, timeoutMs);
    const latencyMs = Math.round(performance.now() - started);
    const assertions: Assertion[] = config.assertions.length ? config.assertions : [{ target: 'count', path: '', op: 'above', value: '0' }];
    const outcomes = assertions.map((assertion) => {
      if (assertion.target === 'count') return evaluateAssertion(assertion, true, records.length);
      if (assertion.target === 'latency') return evaluateAssertion(assertion, true, latencyMs);
      if (assertion.op === 'contains' || assertion.op === 'notContains') {
        const present = records.some((record) => record.toLowerCase().includes(assertion.value.toLowerCase()));
        return { label: `answers ${assertion.op} ${assertion.value}`, ok: assertion.op === 'contains' ? present : !present, actual: records.join(', ').slice(0, 200) || '(none)' };
      }
      return evaluateAssertion(assertion, records.length > 0, records.join(', '));
    });
    const error = stepError(outcomes);
    return [{ name: 'resolve', target, ok: error === null, latencyMs, status: null, error, assertions: outcomes, extracted: [] }];
  } catch (error) {
    return [{ name: 'resolve', target, ok: false, latencyMs: null, status: null, error: describeError(error), assertions: [], extracted: [] }];
  }
}

export async function executeCheck(check: CheckConfig, secrets: Record<string, string>, timeoutMs: number): Promise<CheckResult> {
  const at = Date.now();
  const steps = check.kind === 'http' ? await runHttp(check.config, secrets, timeoutMs) : check.kind === 'tcp' ? await runTcp(check.config, timeoutMs) : await runDns(check.config, timeoutMs);
  return summarise(at, steps);
}
