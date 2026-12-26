import { describe, expect, it } from 'vitest';
import { bucketQuantile, parsePrometheus, promBuckets, promGroup, promMax, promSum } from '@/core/metrics/prometheus';
import { clientIp, isPrivateIp, maskPath, parseAccessLine, parseAccessLog, plainIp, routeOf } from '@/core/web/access-log';
import type { AccessHit } from '@/core/web/access-log';
import { classifyAgent, isAutomated } from '@/core/web/agents';
import { statusTimeline, summarizeHits, tallyBy, topAgents, topRoutes } from '@/core/web/traffic';

const NOW = Date.UTC(2026, 11, 24, 12, 0, 0);
const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const read = (text: string) => parseAccessLine({ at: NOW, text });
const json = (value: unknown) => read(JSON.stringify(value));

describe('access log formats', () => {
  it('reads an nginx combined line with its zone offset', () => {
    expect(read(`203.0.113.7 - - [24/Dec/2026:15:00:01 +0300] "GET /orders?page=2 HTTP/1.1" 200 512 "https://shop.example.com/" "${CHROME}"`)).toEqual({
      at: Date.UTC(2026, 11, 24, 12, 0, 1),
      ip: '203.0.113.7',
      method: 'GET',
      path: '/orders?page=2',
      status: 200,
      bytes: 512,
      ms: null,
      agent: CHROME,
      referer: 'https://shop.example.com/',
      host: '',
    });
  });

  it('takes the request time and the forwarded client an nginx behind a balancer appends', () => {
    const hit = read('10.0.0.2 - - [24/Dec/2026:12:00:01 +0000] "POST /api/orders HTTP/1.1" 502 0 "-" "curl/8.5.0" "198.51.100.4, 10.0.0.9" rt=0.250 uct="0.001"');
    expect(hit).toMatchObject({ ip: '198.51.100.4', ms: 250, status: 502, bytes: 0, referer: '', agent: 'curl/8.5.0' });
  });

  it('reads an Apache common line, where a dash size means no body', () => {
    expect(read('192.0.2.1 - frank [10/Oct/2026:13:55:36 -0700] "GET /logo.gif HTTP/1.0" 304 -')).toMatchObject({ at: Date.UTC(2026, 9, 10, 20, 55, 36), status: 304, bytes: 0, ms: null, agent: '' });
  });

  it('reads an Apache vhost_combined line', () => {
    expect(read('www.example.com:443 192.0.2.1 - - [24/Dec/2026:12:00:00 +0000] "GET / HTTP/2.0" 200 10 "-" "curl/8"')).toMatchObject({ host: 'www.example.com', ip: '192.0.2.1' });
  });

  it('reads a Traefik common line with its milliseconds', () => {
    const hit = read('192.168.1.5 - - [24/Dec/2026:12:00:00 +0000] "GET /health HTTP/1.1" 200 2 "-" "kube-probe/1.31" 42 "shop@docker" "http://10.1.0.4:8080" 7ms');
    expect(hit).toMatchObject({ ip: '192.168.1.5', ms: 7, status: 200, path: '/health' });
  });

  it('reads a Traefik JSON line, whose Duration is in nanoseconds', () => {
    const hit = json({ ClientHost: '203.0.113.9', DownstreamStatus: 404, DownstreamContentSize: 19, Duration: 2_500_000, RequestMethod: 'GET', RequestPath: '/nope', RequestHost: 'Shop.Example.com', StartUTC: '2026-12-24T12:00:00.5Z', 'request_User-Agent': 'curl/8', 'request_X-Forwarded-For': '1.1.1.1' });
    expect(hit).toEqual({ at: NOW + 500, ip: '203.0.113.9', method: 'GET', path: '/nope', status: 404, bytes: 19, ms: 2.5, agent: 'curl/8', referer: '', host: 'shop.example.com' });
  });

  it('reads a Caddy JSON line, whose duration and timestamp are in seconds', () => {
    const hit = json({ level: 'info', ts: 1_798_113_600.25, logger: 'http.log.access.log0', msg: 'handled request', request: { remote_ip: '10.0.0.1', client_ip: '203.0.113.2', method: 'GET', host: 'shop.example.com', uri: '/a?b=1', headers: { 'User-Agent': ['curl/8'], Referer: ['https://x.example/'] } }, duration: 0.012, size: 100, status: 201 });
    expect(hit).toMatchObject({ at: 1_798_113_600_250, ip: '203.0.113.2', path: '/a?b=1', status: 201, bytes: 100, agent: 'curl/8', referer: 'https://x.example/', host: 'shop.example.com' });
    expect(hit?.ms).toBeCloseTo(12, 6);
  });

  it('reads an nginx JSON line with string numbers', () => {
    const hit = json({ time_iso8601: '2026-12-24T15:00:00+03:00', remote_addr: '203.0.113.3', request: 'DELETE /cart/9 HTTP/1.1', status: '204', body_bytes_sent: '0', request_time: '0.004', http_user_agent: 'okhttp/4', http_host: 'shop.example.com' });
    expect(hit).toEqual({ at: NOW, ip: '203.0.113.3', method: 'DELETE', path: '/cart/9', status: 204, bytes: 0, ms: 4, agent: 'okhttp/4', referer: '', host: 'shop.example.com' });
  });

  it('reads the Envoy default text format', () => {
    const hit = read('[2026-12-24T12:00:00.310Z] "POST /api/v1/locations HTTP/2" 204 - 154 0 226 100 "203.0.113.8" "nsq2http" "cc21d9b0-cf5c-432b-8c7e-98aeb7988cd2" "locations" "tcp://10.0.2.1:80"');
    expect(hit).toEqual({ at: NOW + 310, ip: '203.0.113.8', method: 'POST', path: '/api/v1/locations', status: 204, bytes: 0, ms: 226, agent: 'nsq2http', referer: '', host: 'locations' });
  });

  it('reads the Istio variant of the Envoy format', () => {
    const hit = read('[2026-12-24T12:00:00.000Z] "GET /status HTTP/1.1" 200 - via_upstream - "-" 0 1234 5 4 "-" "curl/8" "id-1" "orders:8000" "10.0.0.7:80" outbound|8000||orders.default.svc.cluster.local 10.0.0.1:5 10.0.0.2:8000 10.0.0.3:6 - default');
    expect(hit).toMatchObject({ bytes: 1234, ms: 5, agent: 'curl/8', host: 'orders:8000' });
  });

  it('reads an Envoy JSON line', () => {
    expect(json({ start_time: '2026-12-24T12:00:00Z', method: 'GET', path: '/x', response_code: 503, duration: 15, bytes_sent: 91, user_agent: 'curl/8', authority: 'orders' })).toMatchObject({ status: 503, ms: 15, bytes: 91, host: 'orders' });
  });

  it('reads an HAProxy httplog line with the request it logged', () => {
    const hit = read('Dec 24 12:00:00 lb1 haproxy[14389]: 203.0.113.5:33317 [24/Dec/2026:12:00:00.655] http-in~ static/srv1 10/0/30/69/109 200 2750 - - ---- 1/1/1/1/0 0/0 {shop.example.com} {} "GET /index.html HTTP/1.1"');
    expect(hit).toMatchObject({ ip: '203.0.113.5', method: 'GET', path: '/index.html', status: 200, bytes: 2750, ms: 109 });
  });

  it('reads a Google Cloud request entry from its fields', () => {
    const hit = parseAccessLine({ at: NOW, text: '', fields: { httpRequest: { requestMethod: 'GET', requestUrl: 'https://shop.example.com/p/1?x=1', status: 200, responseSize: '812', latency: '0.031s', remoteIp: '198.51.100.1', userAgent: 'curl/8' } } });
    expect(hit).toMatchObject({ path: '/p/1?x=1', host: 'shop.example.com', bytes: 812, ms: 31, ip: '198.51.100.1' });
  });

  it('reads a framework development line', () => {
    expect(read(' GET /dashboard 200 in 1.5s (compile: 1s)')).toMatchObject({ method: 'GET', path: '/dashboard', status: 200, ms: 1500, ip: null, bytes: null });
  });

  it('counts broken and unrelated lines instead of inventing requests', () => {
    const lines = ['', '   ', '{"level":"info","msg":"started"}', '{"request":', 'nginx: [warn] conflicting server name', '203.0.113.1 - - [24/Dec/2026:12:00:00 +0000] "GET / HTTP/1.1" 999 1', 'GET / 200 in 3ms'].map((text) => ({ at: NOW, text }));
    const found = parseAccessLog(lines);
    expect(found.hits).toHaveLength(1);
    expect(found.unread).toBe(4);
  });

  it('keeps a TLS probe on the plain port as a request without a method', () => {
    expect(read('203.0.113.1 - - [24/Dec/2026:12:00:00 +0000] "\\x16\\x03\\x01" 400 157 "-" "-"')).toMatchObject({ method: '', status: 400, agent: '' });
  });
});

describe('addresses and paths', () => {
  it('tells private networks from public ones', () => {
    for (const ip of ['10.1.2.3', '172.16.0.1', '172.31.255.1', '192.168.0.1', '100.64.0.1', '169.254.1.1', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1']) expect(isPrivateIp(ip), ip).toBe(true);
    for (const ip of ['172.32.0.1', '100.128.0.1', '8.8.8.8', '2001:db8::1']) expect(isPrivateIp(ip), ip).toBe(false);
  });

  it('strips ports and brackets and refuses what is not an address', () => {
    expect(plainIp('203.0.113.1:5000')).toBe('203.0.113.1');
    expect(plainIp('[2001:DB8::1]:443')).toBe('2001:db8::1');
    expect(plainIp('::ffff:203.0.113.1')).toBe('203.0.113.1');
    expect(plainIp('999.1.1.1')).toBeNull();
    expect(plainIp('unknown')).toBeNull();
    expect(plainIp('-')).toBeNull();
  });

  it('believes a forwarded address only when the direct peer is private', () => {
    expect(clientIp('203.0.113.1', '6.6.6.6')).toBe('203.0.113.1');
    expect(clientIp('10.0.0.1', '10.0.0.9, 198.51.100.7')).toBe('198.51.100.7');
    expect(clientIp('10.0.0.1', '')).toBe('10.0.0.1');
    expect(clientIp(null, undefined)).toBeNull();
  });

  it('hides secrets in a query and keeps the rest', () => {
    expect(maskPath('/cb?code=abc&state=1&access_token=t&api_key=k&q=shoes&flag')).toBe('/cb?code=…&state=1&access_token=…&api_key=…&q=shoes&flag');
    expect(maskPath('/plain/path')).toBe('/plain/path');
  });

  it('folds identifiers into one route', () => {
    expect(routeOf('/users/42/orders/3f2b8c1a-9d4e-4f6a-8b2c-1a2b3c4d5e6f?x=1')).toBe('/users/:id/orders/:id');
    expect(routeOf('/blobs/507f1f77bcf86cd799439011#top')).toBe('/blobs/:id');
    expect(routeOf('/api/v2/health')).toBe('/api/v2/health');
    expect(routeOf('')).toBe('/');
  });
});

describe('visitors', () => {
  it('names scanners, AI and search crawlers before the browser they pose as', () => {
    expect(classifyAgent('Mozilla/5.0 (compatible; Nuclei)')).toEqual({ kind: 'scanner', name: 'Nuclei' });
    expect(classifyAgent('sqlmap/1.8')).toEqual({ kind: 'scanner', name: 'sqlmap' });
    expect(classifyAgent('Mozilla/5.0 (compatible; GPTBot/1.2)')).toEqual({ kind: 'ai', name: 'GPTBot' });
    expect(classifyAgent('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)')).toEqual({ kind: 'search', name: 'Googlebot' });
    expect(classifyAgent('kube-probe/1.31').kind).toBe('monitor');
    expect(classifyAgent('Mozilla/5.0 HeadlessChrome/131.0').kind).toBe('library');
    expect(classifyAgent('SomethingBot/1.0').kind).toBe('other');
  });

  it('names real browsers and tells them from automation', () => {
    expect(classifyAgent(CHROME)).toEqual({ kind: 'browser', name: 'Chrome' });
    expect(classifyAgent(`${CHROME} Edg/131.0`)).toEqual({ kind: 'browser', name: 'Edge' });
    expect(classifyAgent('-')).toEqual({ kind: 'empty', name: '—' });
    expect(isAutomated('browser')).toBe(false);
    expect(isAutomated('empty')).toBe(true);
  });
});

const hit = (patch: Partial<AccessHit>): AccessHit => ({ at: NOW, ip: '203.0.113.1', method: 'GET', path: '/', status: 200, bytes: 100, ms: 10, agent: CHROME, referer: '', host: '', ...patch });

describe('traffic', () => {
  it('counts statuses, clients and percentiles without treating unmeasured as zero', () => {
    const summary = summarizeHits([...[10, 20, 30, 40, 50].map((ms) => hit({ ms })), hit({ ms: null, bytes: null, status: 302, ip: null }), hit({ ms: null, status: 404, ip: '198.51.100.1' }), hit({ ms: null, status: 500 })]);
    expect(summary.byClass).toEqual({ '2xx': 5, '3xx': 1, '4xx': 1, '5xx': 1 });
    expect(summary).toMatchObject({ requests: 8, clients: 2, bytes: 700, meanMs: 30 });
    expect(summary.latency).toMatchObject({ p50: 30, p95: 48, samples: 5 });
  });

  it('gives no percentile from too few samples', () => {
    expect(summarizeHits([hit({}), hit({})]).latency).toEqual({ p50: null, p95: null, p99: null, samples: 2 });
    expect(summarizeHits([]).meanMs).toBeNull();
  });

  it('separates server errors from refused requests and sorts by volume', () => {
    const rows = tallyBy([hit({ path: '/b', status: 500, ms: null }), hit({ path: '/a', status: 401, ms: null }), hit({ path: '/a', at: NOW + 5, ms: null })], (item) => item.path);
    expect(rows.map((row) => row.key)).toEqual(['/a', '/b']);
    expect(rows[0]).toMatchObject({ errors: 0, denied: 1, meanMs: null, lastAt: NOW + 5 });
    expect(rows[1]).toMatchObject({ errors: 1, denied: 0 });
  });

  it('groups routes and visitors', () => {
    const hits = [hit({ path: '/orders/1' }), hit({ path: '/orders/2' }), hit({ method: '', path: '/x', agent: '' })];
    expect(topRoutes(hits)[0]).toMatchObject({ method: 'GET', route: '/orders/:id', requests: 2 });
    expect(topRoutes(hits)[1]).toMatchObject({ method: '?', route: '/x' });
    expect(topAgents(hits).map((row) => [row.kind, row.name, row.requests])).toEqual([['browser', 'Chrome', 2], ['empty', '—', 1]]);
  });

  it('puts only the hits inside the window on the timeline', () => {
    const rows = statusTimeline([hit({ at: NOW - 1 }), hit({ at: NOW }), hit({ at: NOW + 59_999, status: 503 }), hit({ at: NOW + 120_000 })], NOW, NOW + 60_000, 6);
    expect(rows).toHaveLength(6);
    expect(rows[0].byClass['2xx']).toBe(1);
    expect(rows[5].byClass['5xx']).toBe(1);
    expect(rows.reduce((total, row) => total + row.byClass['2xx'] + row.byClass['5xx'], 0)).toBe(2);
  });
});

describe('prometheus text', () => {
  const text = [
    '# HELP http_requests_total Requests.',
    '# TYPE http_requests_total counter',
    'http_requests_total{code="200",path="/a,b}\\"c\\\\d\\ne"} 10 1700000000000',
    'http_requests_total{code="500",path="/"} 2',
    'up 1',
    'broken{ 3',
    'nan_metric NaN',
    'cert_expiry 1.7e+09',
    'h_bucket{le="0.1"} 50',
    'h_bucket{le="0.5"} 90',
    'h_bucket{le="+Inf"} 100',
  ].join('\r\n');
  const samples = parsePrometheus(text);

  it('reads labels with commas, braces and escapes, skipping what is not a number', () => {
    expect(samples[0]).toEqual({ name: 'http_requests_total', labels: { code: '200', path: '/a,b}"c\\d\ne' }, value: 10 });
    expect(samples.map((sample) => sample.name)).not.toContain('nan_metric');
    expect(samples.map((sample) => sample.name)).not.toContain('broken');
    expect(samples.find((sample) => sample.name === 'cert_expiry')?.value).toBe(1_700_000_000);
  });

  it('answers null, not zero, for a metric that is not there', () => {
    expect(promSum(samples, 'missing')).toBeNull();
    expect(promMax(samples, 'missing')).toBeNull();
    expect(promSum(samples, 'http_requests_total')).toBe(12);
    expect(promSum(samples, 'http_requests_total', (labels) => labels.code === '500')).toBe(2);
    expect(promMax(samples, ['up', 'http_requests_total'])).toBe(10);
    expect([...promGroup(samples, 'http_requests_total', 'code')]).toEqual([['200', 10], ['500', 2]]);
  });

  it('reads a quantile from buckets, of everything or since the last reading', () => {
    const now = promBuckets(samples, 'h');
    expect(now).toEqual({ '0.1': 50, '0.5': 90, '+Inf': 100 });
    expect(bucketQuantile(now, null, 0.5)).toBeCloseTo(0.1, 9);
    expect(bucketQuantile(now, null, 0.7)).toBeCloseTo(0.3, 9);
    expect(bucketQuantile(now, null, 0.99)).toBe(0.5);
    expect(bucketQuantile(now, { '0.1': 50, '0.5': 50, '+Inf': 50 }, 0.5)).toBeCloseTo(0.1 + 0.4 * (25 / 40), 9);
    expect(bucketQuantile(now, now, 0.5)).toBeNull();
    expect(bucketQuantile({ '0.1': 1, '+Inf': 1 }, now, 0.5)).toBeNull();
  });
});
