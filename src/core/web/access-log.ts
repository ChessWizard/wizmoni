export interface AccessHit {
  at: number;
  ip: string | null;
  method: string;
  path: string;
  status: number;
  bytes: number | null;
  ms: number | null;
  agent: string;
  referer: string;
  host: string;
}

export interface AccessLine {
  at: number;
  text: string;
  fields?: Record<string, unknown>;
}

type Value = Record<string, unknown>;

const METHODS = /^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS|CONNECT|TRACE|PROPFIND|MKCOL|COPY|MOVE|LOCK|UNLOCK|REPORT|SEARCH|PRI|DEBUG|TRACK)$/;
const COMBINED = /^(?:(\S+?)(?::\d+)? )?([0-9a-fA-F.:]+|-) \S+ (?:\S+|"[^"]*") \[([^\]]+)\] "((?:[^"\\]|\\.)*)" (\d{3}) (\d+|-)(?: "((?:[^"\\]|\\.)*)" "((?:[^"\\]|\\.)*)")?(.*)$/;
const ENVOY = /^\[(\d{4}-\d\d-\d\dT[^\]]+)\] "((?:[^"\\]|\\.)*)" (\d{3}) (?:\S+ )?(.*)$/;
const HAPROXY = /(?:^|\s)(\[?[0-9a-fA-F.:]+\]?):\d+ \[([^\]]+)\] (\S+) (\S+) (-?\d+)\/(-?\d+)\/(-?\d+)\/(-?\d+)\/\+?(-?\d+) (\d{3}|-1) \+?(\d+) [^"]*"((?:[^"\\]|\\.)*)"?\s*$/;
const DEV = /^\s*(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS) (\/\S*) (\d{3})(?: in)? ([\d.]+) ?(ms|s)\b/;
const MONTHS: Record<string, number> = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
const CLF_TIME = /^(\d{2})\/([A-Z][a-z]{2})\/(\d{4}):(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?: ([+-])(\d{2})(\d{2}))?$/;
const PATH_LIMIT = 2_000;
const AGENT_LIMIT = 400;

function clfTime(text: string): number | null {
  const match = CLF_TIME.exec(text);
  if (!match) return null;
  const month = MONTHS[match[2]];
  if (month === undefined) return null;
  const local = Date.UTC(Number(match[3]), month, Number(match[1]), Number(match[4]), Number(match[5]), Number(match[6]));
  const offset = match[7] ? (match[7] === '-' ? -1 : 1) * (Number(match[8]) * 60 + Number(match[9])) * 60_000 : 0;
  return local - offset;
}

function bare(value: string | null | undefined): string {
  const text = (value ?? '').trim();
  return text === '-' ? '' : text;
}

function unmapped(ip: string): string {
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(ip);
  if (!hex) return ip.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '');
  const [high, low] = [parseInt(hex[1], 16), parseInt(hex[2], 16)];
  return [high >> 8, high & 255, low >> 8, low & 255].join('.');
}

export function isPrivateIp(ip: string): boolean {
  const value = unmapped(ip).toLowerCase();
  if (/^\d+\.\d+\.\d+\.\d+$/.test(value)) {
    const [a, b] = value.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
  }
  return value === '::1' || value === '::' || /^f[cd]/.test(value) || /^fe[89ab]/.test(value);
}

export function plainIp(value: string | null | undefined): string | null {
  const text = bare(value).replace(/^"|"$/g, '');
  if (!text) return null;
  const bracketed = /^\[([0-9a-fA-F:.]+)\](?::\d+)?$/.exec(text);
  const candidate = bracketed ? bracketed[1] : /^\d+\.\d+\.\d+\.\d+:\d+$/.test(text) ? text.slice(0, text.lastIndexOf(':')) : text;
  const mapped = unmapped(candidate);
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(mapped)) return mapped.split('.').every((part) => Number(part) <= 255) ? mapped : null;
  return mapped.includes(':') && /^[0-9a-fA-F:.]+$/.test(mapped) ? mapped.toLowerCase() : null;
}

export function clientIp(direct: string | null, forwarded: string | null | undefined): string | null {
  const chain = bare(forwarded)
    .split(',')
    .map((item) => plainIp(item))
    .filter((item): item is string => item !== null);
  const near = plainIp(direct);
  if (near && !isPrivateIp(near)) return near;
  return chain.find((item) => !isPrivateIp(item)) ?? chain[0] ?? near;
}

function requestOf(text: string): { method: string; path: string } {
  const [first = '', second = ''] = text.split(' ');
  if (METHODS.test(first)) return { method: first, path: second || '/' };
  return { method: '', path: text };
}

function hit(value: Omit<AccessHit, 'agent' | 'referer' | 'host' | 'path'> & Partial<Pick<AccessHit, 'agent' | 'referer' | 'host'>> & { path: string }): AccessHit | null {
  if (!Number.isInteger(value.status) || value.status < 100 || value.status > 599) return null;
  return {
    at: value.at,
    ip: value.ip,
    method: value.method.toUpperCase().slice(0, 12),
    path: value.path.slice(0, PATH_LIMIT),
    status: value.status,
    bytes: value.bytes !== null && Number.isFinite(value.bytes) ? value.bytes : null,
    ms: value.ms !== null && Number.isFinite(value.ms) && value.ms >= 0 ? value.ms : null,
    agent: bare(value.agent).slice(0, AGENT_LIMIT),
    referer: bare(value.referer).slice(0, PATH_LIMIT),
    host: bare(value.host).toLowerCase().slice(0, 255),
  };
}

function trailing(rest: string): { ms: number | null; forwarded: string } {
  const forwarded = [...rest.matchAll(/"([^"]*)"/g)].map((match) => match[1]).find((item) => item.split(',').some((part) => plainIp(part) !== null)) ?? '';
  const traefik = /\b(\d+)ms\s*$/.exec(rest);
  if (traefik) return { ms: Number(traefik[1]), forwarded };
  const labelled = /\b(?:rt|request_time|uct|time)=\"?(\d+\.\d+)/.exec(rest);
  if (labelled) return { ms: Number(labelled[1]) * 1000, forwarded };
  const bareTime = /(?:^|\s)(\d+\.\d{3})(?=\s|$)/.exec(rest.replace(/"[^"]*"/g, ' '));
  return { ms: bareTime ? Number(bareTime[1]) * 1000 : null, forwarded };
}

function lowered(value: Value): Map<string, unknown> {
  return new Map(Object.entries(value).map(([key, item]) => [key.toLowerCase().replace(/[^a-z0-9]/g, ''), item]));
}

function textOf(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) return textOf(value[0]);
  return '';
}

function firstOf(fields: Map<string, unknown>, ...names: string[]): string {
  for (const name of names) {
    const text = textOf(fields.get(name));
    if (text) return text;
  }
  return '';
}

function objectOf(value: unknown): Value | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Value) : null;
}

function headerOf(headers: Value | null, name: string): string {
  if (!headers) return '';
  const key = Object.keys(headers).find((item) => item.toLowerCase() === name);
  return key ? textOf(headers[key]) : '';
}

function timeOf(value: string): number | null {
  if (!value) return null;
  const clf = clfTime(value);
  if (clf !== null) return clf;
  if (/^\d+(\.\d+)?$/.test(value)) {
    const number = Number(value);
    return number > 1e17 ? number / 1e6 : number > 1e14 ? number / 1e3 : number > 1e11 ? number : number * 1000;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function durationMs(fields: Map<string, unknown>): number | null {
  const milliseconds = firstOf(fields, 'durationms', 'latencyms', 'responsetimems', 'elapsedms', 'timetakenms', 'responsetime');
  if (milliseconds && Number.isFinite(Number(milliseconds))) return Number(milliseconds);
  const seconds = firstOf(fields, 'requesttime', 'upstreamresponsetime', 'durations', 'latencys');
  if (seconds && Number.isFinite(Number(seconds))) return Number(seconds) * 1000;
  const loose = firstOf(fields, 'latency', 'duration', 'elapsed');
  const unit = /^([\d.]+)\s*(µs|us|ms|s)$/.exec(loose);
  if (unit) return Number(unit[1]) * (unit[2] === 's' ? 1000 : unit[2] === 'ms' ? 1 : 0.001);
  return null;
}

function fromCloud(at: number, request: Value): AccessHit | null {
  const url = textOf(request.requestUrl);
  let path = url;
  let host = '';
  try {
    const parsed = new URL(url);
    path = `${parsed.pathname}${parsed.search}`;
    host = parsed.hostname;
  } catch {
    path = url || '/';
  }
  const latency = /^([\d.]+)s$/.exec(textOf(request.latency));
  return hit({ at, ip: plainIp(textOf(request.remoteIp)), method: textOf(request.requestMethod), path, status: Number(request.status), bytes: request.responseSize === undefined ? null : Number(request.responseSize), ms: latency ? Number(latency[1]) * 1000 : null, agent: textOf(request.userAgent), referer: textOf(request.referer), host });
}

function fromJson(at: number, value: Value): AccessHit | null {
  const fields = lowered(value);
  const nested = objectOf(value.request) ?? objectOf(value.req);
  if (nested) {
    const headers = objectOf(nested.headers);
    const answer = objectOf(value.response) ?? objectOf(value.res);
    const status = Number(textOf(value.status) || textOf(answer?.statusCode) || textOf(answer?.status) || textOf(value.statusCode));
    const seconds = typeof value.duration === 'number' && textOf(value.logger).startsWith('http.log') ? value.duration * 1000 : null;
    return hit({
      at: timeOf(firstOf(fields, 'ts', 'time', 'timestamp')) ?? at,
      ip: clientIp(textOf(nested.client_ip) || textOf(nested.remote_ip) || textOf(nested.remoteAddress) || textOf(nested.ip), headerOf(headers, 'x-forwarded-for')),
      method: textOf(nested.method),
      path: textOf(nested.uri) || textOf(nested.url) || textOf(nested.path) || '/',
      status,
      bytes: value.size === undefined ? null : Number(value.size),
      ms: seconds ?? durationMs(fields),
      agent: headerOf(headers, 'user-agent'),
      referer: headerOf(headers, 'referer'),
      host: textOf(nested.host) || headerOf(headers, 'host'),
    });
  }
  const line = firstOf(fields, 'request');
  const parsed = line ? requestOf(line) : null;
  const method = parsed?.method || firstOf(fields, 'requestmethod', 'method', 'httpmethod', 'verb');
  const path = parsed?.path || firstOf(fields, 'requesturi', 'requestpath', 'uri', 'path', 'url', 'httppath');
  const status = Number(firstOf(fields, 'downstreamstatus', 'status', 'statuscode', 'responsecode', 'httpstatus', 'httpstatuscode'));
  if (!method && !path) return null;
  const nanoseconds = fields.has('downstreamstatus') && typeof value.Duration === 'number' ? value.Duration / 1e6 : null;
  const envoy = fields.has('responsecode') && typeof value.duration === 'number' ? value.duration : null;
  return hit({
    at: timeOf(firstOf(fields, 'startutc', 'timeiso8601', 'timestamp', 'time', 'ts', 'starttime', 'timelocal', 'datetime')) ?? at,
    ip: clientIp(firstOf(fields, 'clienthost', 'clientip', 'remoteaddr', 'remoteip', 'ip', 'remoteaddress', 'client', 'downstreamremoteaddress'), firstOf(fields, 'xforwardedfor', 'httpxforwardedfor', 'forwardedfor', 'requestxforwardedfor')),
    method,
    path: path || '/',
    status,
    bytes: firstOf(fields, 'downstreamcontentsize', 'bodybytessent', 'bytessent', 'responsesize', 'size', 'bytes') ? Number(firstOf(fields, 'downstreamcontentsize', 'bodybytessent', 'bytessent', 'responsesize', 'size', 'bytes')) : null,
    ms: nanoseconds ?? envoy ?? durationMs(fields),
    agent: firstOf(fields, 'requestuseragent', 'httpuseragent', 'useragent', 'agent'),
    referer: firstOf(fields, 'requestreferer', 'httpreferer', 'referer', 'referrer'),
    host: firstOf(fields, 'requesthost', 'httphost', 'host', 'servername', 'authority', 'requestaddr'),
  });
}

export function parseAccessLine(line: AccessLine): AccessHit | null {
  const cloud = objectOf(line.fields?.httpRequest);
  if (cloud) return fromCloud(line.at, cloud);
  const structured = objectOf(line.fields?.jsonPayload);
  if (structured) {
    const found = fromJson(line.at, structured);
    if (found) return found;
  }
  const text = line.text.trim();
  if (text.startsWith('{')) {
    try {
      const value = objectOf(JSON.parse(text));
      return value ? fromJson(line.at, value) : null;
    } catch {
      return null;
    }
  }
  const combined = COMBINED.exec(text);
  if (combined) {
    const { ms, forwarded } = trailing(combined[9] ?? '');
    return hit({ at: clfTime(combined[3]) ?? line.at, ip: clientIp(combined[2], forwarded), ...requestOf(combined[4]), status: Number(combined[5]), bytes: combined[6] === '-' ? 0 : Number(combined[6]), ms, agent: combined[8], referer: combined[7], host: combined[1] ?? '' });
  }
  const envoy = ENVOY.exec(text);
  if (envoy) {
    const quoted = [...envoy[4].matchAll(/"([^"]*)"/g)].map((match) => match[1]);
    const numbers = envoy[4].replace(/"[^"]*"/g, ' ').trim().split(/\s+/).filter((item) => /^\d+$/.test(item)).map(Number);
    const [, , duration] = numbers;
    const tail = quoted.slice(-5);
    return hit({ at: Date.parse(envoy[1]) || line.at, ip: clientIp(null, tail[0]), ...requestOf(envoy[2]), status: Number(envoy[3]), bytes: numbers[1] ?? null, ms: duration ?? null, agent: tail[1] ?? '', referer: '', host: tail[3] ?? '' });
  }
  const haproxy = HAPROXY.exec(text);
  if (haproxy) {
    const total = Number(haproxy[9]);
    return hit({ at: clfTime(haproxy[2]) ?? line.at, ip: plainIp(haproxy[1].replace(/^\[|\]$/g, '')), ...requestOf(haproxy[12]), status: Number(haproxy[10]), bytes: Number(haproxy[11]), ms: total >= 0 ? total : null, host: '' });
  }
  const dev = DEV.exec(text);
  if (dev) return hit({ at: line.at, ip: null, method: dev[1], path: dev[2], status: Number(dev[3]), bytes: null, ms: Number(dev[4]) * (dev[5] === 's' ? 1000 : 1) });
  return null;
}

export function parseAccessLog(lines: readonly AccessLine[]): { hits: AccessHit[]; unread: number } {
  const hits: AccessHit[] = [];
  let unread = 0;
  for (const line of lines) {
    const found = parseAccessLine(line);
    if (found) hits.push(found);
    else if (line.text.trim()) unread += 1;
  }
  return { hits, unread };
}

const SECRET_PARAM = /(token|secret|password|passwd|pwd|passcode|code|key|auth|session|signature|sig|jwt|otp|credential)/i;

export function maskPath(path: string): string {
  const at = path.indexOf('?');
  if (at === -1) return path;
  const query = path
    .slice(at + 1)
    .split('&')
    .map((pair) => {
      const cut = pair.indexOf('=');
      if (cut === -1) return pair;
      return SECRET_PARAM.test(pair.slice(0, cut)) ? `${pair.slice(0, cut)}=…` : pair;
    })
    .join('&');
  return `${path.slice(0, at)}?${query}`;
}

const ID_PART = /^(\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{16,}|[A-Za-z0-9_-]*\d[A-Za-z0-9_-]{19,})$/i;

export function routeOf(path: string): string {
  const clean = path.split('?')[0].split('#')[0] || '/';
  return clean
    .split('/')
    .map((part) => (ID_PART.test(part) ? ':id' : part))
    .join('/')
    .slice(0, 200);
}
