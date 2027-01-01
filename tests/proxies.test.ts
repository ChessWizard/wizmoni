import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MASKED } from '@/core/hosts/mask';
import { parsePrometheus } from '@/core/metrics/prometheus';
import { maskConfig, maskJson, secretFile, skippedFile } from '@/core/proxies/config';
import { deriveProxy, downPools, proxyReachable } from '@/core/proxies/derive';
import type { ProxySnapshot } from '@/core/proxies/derive';
import { emptyReading, parseStubStatus, readApache, readCaddy, readEnvoy, readHaproxy, readNginxPlus, readTraefik, statusAddresses } from '@/core/proxies/status';
import type { ProxyReading } from '@/core/proxies/status';
import { proxyConfigSchema } from '@/core/resources/kinds';
import { proxyQuery } from '@/services/explorer/proxies';
import { requestQuery } from '@/services/explorer/requests';
import type { Reachable } from '@/services/hosts/access';
import { readLogs } from '@/services/logs/read';
import { copyProxyConfig, proxyConfigReadable, readProxyConfig } from '@/services/proxies/config';
import { readProxy } from '@/services/proxies/monitor';
import { readProxyStatus } from '@/services/proxies/status';
import type { ResourceRecord } from '@/services/resources/repo';
import { nextLogWindow, noteLogWindow, readWebLog } from '@/services/weblogs/read';

vi.mock('@/services/logs/read', () => ({ readLogs: vi.fn() }));
vi.mock('@/services/hosts/platform', () => ({ hostPlatform: vi.fn(async () => null) }));

const NOW = Date.UTC(2026, 11, 24, 12, 0, 0);
const STUB = 'Active connections: 291 \nserver accepts handled requests\n 16630948 16630940 31070465 \nReading: 6 Writing: 179 Waiting: 106 \n';
const HAPROXY = [
  '# pxname,svname,qcur,scur,slim,stot,bin,bout,econ,eresp,status,weight,downtime,req_tot,hrsp_1xx,hrsp_2xx,hrsp_3xx,hrsp_4xx,hrsp_5xx,rtime,ttime,addr,last_chk,',
  'web,FRONTEND,,3,2000,120,1000,5000,,,OPEN,,,400,0,380,0,15,5,,,,,',
  'app,s1,0,1,,60,500,2500,0,1,UP,100,0,,0,58,0,1,1,12,20,10.0.0.1:80,"L7OK, ""fine""",',
  'app,s2,0,0,,40,100,200,3,0,DOWN,100,90,,0,40,0,0,0,0,0,10.0.0.2:80,,',
  'app,BACKEND,2,1,200,100,600,2700,3,1,UP,200,0,400,0,98,0,1,1,12,20,,,',
].join('\n');
const TRAEFIK = [
  'process_start_time_seconds 1798113000',
  'traefik_entrypoint_requests_total{code="200",entrypoint="web",method="GET",protocol="http"} 90',
  'traefik_entrypoint_requests_total{code="502",entrypoint="web",method="GET",protocol="http"} 10',
  'traefik_entrypoint_request_duration_seconds_sum{code="200",entrypoint="web"} 5',
  'traefik_entrypoint_request_duration_seconds_count{code="200",entrypoint="web"} 100',
  'traefik_entrypoint_request_duration_seconds_bucket{code="200",entrypoint="web",le="0.1"} 80',
  'traefik_entrypoint_request_duration_seconds_bucket{code="200",entrypoint="web",le="+Inf"} 100',
  'traefik_service_requests_total{code="200",service="shop@docker"} 7',
  'traefik_service_server_up{service="shop@docker",url="http://10.0.0.1:80"} 1',
  'traefik_service_server_up{service="shop@docker",url="http://10.0.0.2:80"} 0',
  'traefik_open_connections{entrypoint="web",protocol="TCP"} 4',
  'traefik_config_last_reload_success 1.798e+09',
  'traefik_tls_certs_not_after{cn="shop.example.com",sans="",serial="1"} 1800000000',
  'go_goroutines 40',
].join('\n');
const CADDY = [
  'caddy_http_requests_in_flight{handler="subroute",server="srv0"} 2',
  'caddy_http_request_duration_seconds_count{code="200",handler="subroute",method="GET",server="srv0"} 30',
  'caddy_http_request_duration_seconds_count{code="200",handler="reverse_proxy",method="GET",server="srv0"} 30',
  'caddy_http_request_duration_seconds_sum{code="200",handler="subroute",method="GET",server="srv0"} 3',
  'caddy_reverse_proxy_upstreams_healthy{upstream="10.0.0.1:80"} 1',
  'caddy_reverse_proxy_upstreams_healthy{upstream="10.0.0.2:80"} 0',
].join('\n');
const APACHE = 'localhost\nServerVersion: Apache/2.4.62 (Unix)\nServerUptimeSeconds: 120\nTotal Accesses: 500\nTotal kBytes: 2\nTotal Duration: 1500\nBusyWorkers: 3\nIdleWorkers: 7\nConnsTotal: 5\nConnsAsyncKeepAlive: 2\nScoreboard: __RWWK....\n';

describe('status pages', () => {
  it('reads nginx stub_status', () => {
    expect(parseStubStatus(STUB)).toMatchObject({ connections: { active: 291, reading: 6, writing: 179, waiting: 106, limit: null }, accepted: 16630948, handled: 16630940, requests: 31070465, byClass: null, uptimeSec: null });
    expect(parseStubStatus('<html>Welcome to nginx!</html>')).toBeNull();
  });

  it('reads the nginx Plus API', () => {
    const reading = readNginxPlus(
      {
        nginx: { version: '1.27.2', build: 'nginx-plus-r33', load_timestamp: '2026-12-24T11:00:00Z' },
        connections: { accepted: 100, dropped: 2, active: 5, idle: 9 },
        requests: { total: 1000 },
        zones: { shop: { requests: 1000, responses: { '2xx': 900, '5xx': 100, total: 1000 } as Record<string, number>, received: 10, sent: 20 } },
        upstreams: { app: { peers: [{ server: '10.0.0.1:80', state: 'up', requests: 10, fails: 1, unavail: 2, response_time: 8 }, { server: '10.0.0.2:80', state: 'unhealthy', downtime: 4000 }] } },
      },
      NOW,
    );
    expect(reading).toMatchObject({ version: '1.27.2 (nginx-plus-r33)', uptimeSec: 3600, accepted: 100, handled: 98, requests: 1000, byClass: { '2xx': 900, '5xx': 100 }, bytesIn: 10, bytesOut: 20 });
    expect(reading.backends.map((peer) => [peer.up, peer.failures, peer.meanMs, peer.downSec])).toEqual([[true, 3, 8, null], [false, 0, null, 4]]);
    expect(readNginxPlus({}, NOW)).toMatchObject({ uptimeSec: null, requests: null, bytesIn: null, byClass: null, accepted: null });
  });

  it('reads Traefik metrics', () => {
    const reading = readTraefik(parsePrometheus(TRAEFIK), '3.2.0', NOW);
    expect(reading).toMatchObject({ version: '3.2.0', uptimeSec: NOW / 1000 - 1798113000, requests: 100, byClass: { '2xx': 90, '5xx': 10 }, durationMs: { sum: 5000, count: 100 }, bytesIn: null, configOk: null });
    expect(reading.connections.active).toBe(4);
    expect(reading.backends.map((item) => item.up)).toEqual([true, false]);
    expect(reading.routes.map((route) => [route.level, route.name, route.requests])).toEqual([['entry', 'web', 100], ['service', 'shop@docker', 7]]);
    expect(reading.certificates).toEqual([{ name: 'shop.example.com', validTo: 1_800_000_000_000 }]);
  });

  it('counts a request once when Caddy has no sites with their own block', () => {
    const chain = parsePrometheus(['encode', 'reverse_proxy'].map((handler) => `caddy_http_request_duration_seconds_count{code="200",handler="${handler}",method="GET",server="srv0"} 30`).concat('caddy_http_request_duration_seconds_count{code="404",handler="file_server",method="GET",server="srv0"} 5').join('\n'));
    expect(readCaddy(chain, null, 0)).toMatchObject({ requests: 35, byClass: { '2xx': 30, '4xx': 5 } });
    const unknown = parsePrometheus(['encode', 'my_module'].map((handler) => `caddy_http_request_duration_seconds_count{code="200",handler="${handler}",method="GET",server="srv0"} ${handler === 'encode' ? 30 : 29}`).join('\n'));
    expect(readCaddy(unknown, null, 0)).toMatchObject({ requests: 30 });
  });

  it('reads Caddy metrics without counting a request once per handler', () => {
    const reading = readCaddy(parsePrometheus(CADDY), [{ address: '10.0.0.1:80', num_requests: 4, fails: 0 }], NOW);
    expect(reading).toMatchObject({ requests: 30, byClass: { '2xx': 30 }, durationMs: { sum: 3000, count: 30 }, uptimeSec: null, configOk: null });
    expect(reading.routes).toEqual([expect.objectContaining({ name: 'srv0', requests: 30, meanMs: 100 })]);
    expect(reading.backends.map((item) => [item.address, item.up, item.active])).toEqual([['10.0.0.1:80', true, 4], ['10.0.0.2:80', false, null]]);
  });

  it('reads the HAProxy CSV', () => {
    const reading = readHaproxy(HAPROXY);
    expect(reading).toMatchObject({ requests: 400, byClass: { '2xx': 380, '4xx': 15, '5xx': 5 }, bytesIn: 1000, bytesOut: 5000, accepted: null, connections: { active: 3, waiting: 2, limit: 2000 } });
    expect(reading?.backends.map((item) => [item.address, item.up, item.failures, item.requests, item.downSec])).toEqual([['10.0.0.1:80', true, 1, 60, 0], ['10.0.0.2:80', false, 3, 40, 90]]);
    expect(readHaproxy('<!DOCTYPE html>\n<html><body>Statistics Report</body></html>')).toBeNull();
    expect(readHaproxy('')).toBeNull();
  });

  it('reads Envoy metrics and clusters, leaving out its own admin listener', () => {
    const samples = parsePrometheus(
      [
        'envoy_http_downstream_rq_total{envoy_http_conn_manager_prefix="ingress"} 100',
        'envoy_http_downstream_rq_total{envoy_http_conn_manager_prefix="admin"} 999',
        'envoy_http_downstream_rq_xx{envoy_response_code_class="2",envoy_http_conn_manager_prefix="ingress"} 95',
        'envoy_http_downstream_rq_xx{envoy_response_code_class="5",envoy_http_conn_manager_prefix="ingress"} 5',
        'envoy_http_downstream_rq_time_bucket{envoy_http_conn_manager_prefix="ingress",le="250"} 100',
        'envoy_server_days_until_first_cert_expiring{} 2147483647',
        'envoy_server_uptime{} 50',
      ].join('\n'),
    );
    const reading = readEnvoy(samples, { cluster_statuses: [{ name: 'app', host_statuses: [{ address: { socket_address: { address: '10.0.0.1', port_value: 80 } }, health_status: { eds_health_status: 'HEALTHY' }, stats: [{ name: 'rq_total', value: '12' }] }, { address: { socket_address: { address: '10.0.0.2', port_value: 80 } }, health_status: { failed_active_health_check: true, eds_health_status: 'HEALTHY' } }] }] }, '1.32.1', NOW);
    expect(reading).toMatchObject({ requests: 100, byClass: { '2xx': 95, '5xx': 5 }, uptimeSec: 50, buckets: { '0.25': 100 }, certificates: [] });
    expect(reading.backends.map((item) => [item.address, item.up, item.state, item.requests])).toEqual([['10.0.0.1:80', true, 'healthy', 12], ['10.0.0.2:80', false, 'failed_active_health_check', null]]);
  });

  it('reads Apache ?auto', () => {
    expect(readApache(APACHE)).toMatchObject({ version: 'Apache/2.4.62 (Unix)', uptimeSec: 120, requests: 500, bytesOut: 2048, durationMs: { sum: 1500, count: 500 }, workers: { busy: 3, idle: 7 }, connections: { active: 5, reading: 1, writing: 2, waiting: 2, limit: 10 } });
    expect(readApache('<html><h1>Apache Server Status</h1></html>')).toBeNull();
  });

  it('builds each engine its status address', () => {
    const main = (engine: Parameters<typeof statusAddresses>[0], url: string) => statusAddresses(engine, url)[0].url;
    expect(main('haproxy', 'http://lb:8404')).toBe('http://lb:8404/stats;csv');
    expect(main('haproxy', 'http://lb:8404/stats;csv')).toBe('http://lb:8404/stats;csv');
    expect(main('haproxy', 'http://lb/haproxy?stats')).toContain(';csv');
    expect(main('apache', 'http://web/server-status?auto')).toBe('http://web/server-status?auto');
    expect(main('envoy', 'http://e:9901')).toBe('http://e:9901/stats/prometheus?usedonly');
    expect(main('nginx_plus', 'http://p:8080/api/9/')).toBe('http://p:8080/api/9');
    expect(main('nginx', 'http://n:8080/basic_status')).toBe('http://n:8080/basic_status');
  });
});

const config = (patch: Record<string, unknown> = {}) => proxyConfigSchema.parse(patch);
const readingOf = (patch: Partial<ProxyReading>): ProxyReading => ({ ...emptyReading('nginx'), ...patch });
const snapshot = (at: number, reading: ProxyReading | null, patch: Partial<ProxySnapshot> = {}): ProxySnapshot => ({ at, reading, statusError: null, statusLatencyMs: 2, sites: [], log: null, logError: null, platform: null, ...patch });
const two = (first: Partial<ProxyReading>, second: Partial<ProxyReading>) => {
  const before = deriveProxy(config(), snapshot(NOW, readingOf(first)), null);
  return deriveProxy(config(), snapshot(NOW + 30_000, readingOf(second)), before.counters);
};

describe('rates between two readings', () => {
  it('shows no rate from a single reading', () => {
    const { derived } = deriveProxy(config(), snapshot(NOW, readingOf({ requests: 100, accepted: 10, handled: 10, byClass: { '2xx': 100 } })), null);
    expect(derived.traffic).toMatchObject({ source: null, requestRate: null, byClass: null, errorShare: null, bytesOutRate: null });
    expect(derived.connections).toMatchObject({ acceptRate: null, droppedRate: null, share: null });
  });

  it('computes rates, shares, dropped connections and latency over the interval', () => {
    const { derived } = two(
      { uptimeSec: 10, requests: 100, accepted: 100, handled: 100, byClass: { '2xx': 100 }, bytesOut: 0, durationMs: { sum: 1000, count: 100 }, buckets: { '0.1': 100, '+Inf': 100 } },
      { uptimeSec: 40, requests: 400, accepted: 160, handled: 130, byClass: { '2xx': 370, '5xx': 30 }, bytesOut: 3000, durationMs: { sum: 7000, count: 400 }, buckets: { '0.1': 400, '+Inf': 400 } },
    );
    expect(derived.traffic).toMatchObject({ source: 'status', requestRate: 10, errorShare: 0.1, clientErrorShare: 0, bytesOutRate: 100, requests: 300, latencySource: 'status' });
    expect(derived.traffic.byClass).toEqual({ '2xx': 9, '3xx': 0, '4xx': 0, '5xx': 1 });
    expect(derived.traffic.latency.mean).toBe(20);
    expect(derived.traffic.latency.p50).toBeCloseTo(50, 6);
    expect(derived.connections).toMatchObject({ acceptRate: 2, droppedRate: 1 });
  });

  it('gives no rate across a restart or a counter that went back', () => {
    expect(two({ uptimeSec: 500, requests: 100 }, { uptimeSec: 5, requests: 900 }).derived.traffic.requestRate).toBeNull();
    const reset = two({ requests: 900, accepted: 900, handled: 900, byClass: { '2xx': 900 } }, { requests: 30, accepted: 30, handled: 30, byClass: { '2xx': 30 } }).derived;
    expect(reset.traffic).toMatchObject({ requestRate: null, byClass: null, errorShare: null });
    expect(reset.connections).toMatchObject({ acceptRate: null, droppedRate: null });
  });

  it('keeps the last counters while the status page does not answer', () => {
    const first = deriveProxy(config({ statusUrl: 'http://n/s' }), snapshot(NOW, readingOf({ requests: 100 })), null);
    const failed = deriveProxy(config({ statusUrl: 'http://n/s' }), snapshot(NOW + 30_000, null, { statusError: 'refused' }), first.counters);
    expect(failed.derived.status).toMatchObject({ configured: true, reachable: false, error: 'refused' });
    expect(failed.counters).toBe(first.counters);
    expect(deriveProxy(config(), snapshot(NOW + 60_000, readingOf({ requests: 700 })), failed.counters).derived.traffic.requestRate).toBe(10);
  });

  it('falls back to the access log, but takes no rate from a cut one', () => {
    const summary = { requests: 60, byClass: { '2xx': 54, '3xx': 0, '4xx': 3, '5xx': 3 }, bytes: 600, clients: 4, latency: { p50: 5, p95: 9, p99: 10, samples: 60 }, meanMs: 6 };
    const read = (truncated: boolean) => deriveProxy(config(), snapshot(NOW, null, { log: { windowSec: 30, summary, unread: 0, truncated } }), null).derived;
    expect(read(false).traffic).toMatchObject({ source: 'log', requestRate: 2, errorShare: 0.05, clientErrorShare: 0.05, bytesOutRate: 20, clients: 4, latencySource: 'log' });
    expect(read(true).traffic).toMatchObject({ source: null, requestRate: null, bytesOutRate: null, errorShare: 0.05 });
  });

  it('rates routes and upstream servers and groups the ones that are down', () => {
    const route = (requests: number, errors: number) => ({ key: 'entry:web', name: 'web', level: 'entry' as const, requests, byClass: { '2xx': requests - errors, '5xx': errors }, bytesOut: null, meanMs: null, sessions: null, limit: null });
    const backend = (address: string, up: boolean, requests: number) => ({ key: `app/${address}`, pool: 'app', address, up, state: '', active: null, requests, failures: null, meanMs: null, weight: null, downSec: null });
    const { derived } = two({ routes: [route(10, 0)], backends: [backend('a', true, 0)] }, { routes: [route(70, 15)], backends: [backend('a', true, 60), backend('b', false, 5)] });
    expect(derived.routes[0]).toMatchObject({ requestRate: 2, errorShare: 0.25, bytesOutRate: null });
    expect(derived.backends.map((item) => [item.requestRate, item.failureRate])).toEqual([[2, null], [null, null]]);
    expect(downPools(derived)).toEqual([{ pool: 'app', total: 2, down: ['b'] }]);
    expect(proxyReachable(derived)).toBe(true);
  });
});

describe('masking proxy configuration', () => {
  const hidden = (text: string, secret: string) => {
    const masked = maskConfig(text);
    expect(masked).not.toContain(secret);
    expect(masked).toContain(MASKED);
  };

  it('hides keys, hashes, bearer values, URL logins and auth headers', () => {
    hidden('-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----', 'MIIabc');
    hidden('users:\n  - "admin:$apr1$H6uskkkW$IgXLP6ewTrSuBkTrqE8wj/"', 'IgXLP6ewTrSuBkTrqE8wj');
    hidden('proxy_set_header Authorization "Basic YWRtaW46c2VjcmV0";', 'YWRtaW46c2VjcmV0');
    hidden('proxy_set_header X-Api-Key k-123456;', 'k-123456');
    hidden('proxy_pass http://svc:pa55w0rd@10.0.0.1:8080;', 'pa55w0rd');
    hidden('user admin insecure-password s3cret', 's3cret');
    hidden('  client_secret: "abc123XYZ"', 'abc123XYZ');
  });

  it('keeps the rest of the file readable', () => {
    const text = 'server {\n  listen 443 ssl;\n  server_name shop.example.com;\n  ssl_certificate_key /etc/nginx/tls/shop.key;\n  auth_basic_user_file /etc/nginx/.htpasswd;\n  proxy_set_header Authorization $http_authorization;\n  proxy_set_header Host $host;\n  server_tokens off;\n}';
    expect(maskConfig(text)).toBe(text);
  });

  it('hides the HAProxy statistics login', () => {
    hidden('listen stats\n  bind :8404\n  stats auth admin:S3cretPass', 'S3cretPass');
  });

  it('hides a quoted password that has punctuation in it', () => {
    hidden('password: "pa;ss,w0rd"', 'w0rd');
  });

  it('hides the password of a URL without a user name', () => {
    hidden('address redis://:hunter2secret@redis:6379/0', 'hunter2secret');
  });

  it('hides a token in a configuration file', () => {
    hidden('providers:\n  consul:\n    token: "a1b2c3d4-consul"', 'a1b2c3d4-consul');
  });

  it('hides values whose names only start like a setting', () => {
    hidden('minio_secret_key: abc-123', 'abc-123');
    hidden('issuer_token = "tok-55"', 'tok-55');
    hidden('hashed_password: q1w2e3', 'q1w2e3');
    hidden('target https://hooks.example.com/in?token=zzz-9;', 'zzz-9');
  });

  it('hides a block of text under a secret name', () => {
    const text = 'providers:\n  vault:\n    token: |\n      line-one-secret\n      line-two-secret\n    address: vault:8200\n';
    const masked = maskConfig(text);
    expect(masked).not.toContain('line-one');
    expect(masked).not.toContain('line-two');
    expect(masked).toContain('address: vault:8200');
  });

  it('keeps settings that only mention a secret', () => {
    const text = 'maxPasswordAttempts: "5"\npasswordlessType: allowed\ntoken_endpoint: https://id.example.com/oauth/v2/token\nssl_password_file /etc/nginx/pass;\n';
    expect(maskConfig(text)).toBe(text);
    expect(maskJson({ credentials: { path: '/run/x', user: 'u1', password: 'p1' }, tokens: ['t1', 't2'], accessTokenLifetime: '43200s' })).toEqual({ credentials: { path: '/run/x', user: MASKED, password: MASKED }, tokens: [MASKED, MASKED], accessTokenLifetime: '43200s' });
  });

  it('masks JSON by key and by content', () => {
    const masked = maskJson({ apps: { http: { password: 'p1', api_token: 't1', pin_hash: 'h1', listen: [':443'], dial: 'http://u:p2@host', port: 80, secret: '' } } }) as Record<string, unknown>;
    expect(masked).toEqual({ apps: { http: { password: MASKED, api_token: MASKED, pin_hash: MASKED, listen: [':443'], dial: `http://u:${MASKED}@host`, port: 80, secret: '' } } });
  });

  it('hides a secret header that Caddy lists as an array', () => {
    expect(JSON.stringify(maskJson({ handler: 'reverse_proxy', headers: { request: { set: { 'X-Api-Key': ['k-live-998877'] } } } }))).not.toContain('k-live-998877');
  });

  it('knows which files to hide or leave out', () => {
    for (const path of ['nginx/.htpasswd', 'traefik/acme.json', 'tls/shop.key', 'keys/id_ed25519', 'x.p12']) expect(secretFile(path, ''), path).toBe(true);
    expect(secretFile('tls/combined.pem', '-----BEGIN PRIVATE KEY-----')).toBe(true);
    expect(secretFile('nginx/nginx.conf', 'worker_processes 1;')).toBe(false);
    for (const path of ['nginx/mime.types', 'nginx/fastcgi_params', 'tls/ca.crt', 'conf.d/x.default']) expect(skippedFile(path), path).toBe(true);
    expect(skippedFile('nginx/conf.d/default.conf')).toBe(false);
  });
});

function tar(files: Record<string, string>): Buffer {
  const parts = Object.entries(files).flatMap(([name, body]) => {
    const header = Buffer.alloc(512);
    header.write(name, 0);
    header.write(`${Buffer.byteLength(body).toString(8).padStart(11, '0')}\0`, 124);
    header.write('0', 156);
    const data = Buffer.alloc(Math.ceil(Buffer.byteLength(body) / 512) * 512);
    data.write(body);
    return [header, data];
  });
  return Buffer.concat([...parts, Buffer.alloc(1024)]);
}

describe('readers against a server on this machine', () => {
  const auths: (string | undefined)[] = [];
  let base = '';
  const bodies: Record<string, string> = {
    '/stub_status': STUB,
    '/metrics': TRAEFIK,
    '/api/version': '{"Version":"3.2.0"}',
    '/caddy/metrics': CADDY,
    '/reverse_proxy/upstreams': '[{"address":"10.0.0.3:80","num_requests":1,"fails":2}]',
    '/stats;csv': HAPROXY,
    '/server-status?auto': APACHE,
    '/stats/prometheus?usedonly': 'envoy_server_uptime{} 9\n',
    '/clusters?format=json': '{"cluster_statuses":[]}',
    '/server_info': '{"version":"abc123/1.32.1/Clean/RELEASE/BoringSSL"}',
    '/api/': '[1,8,9]',
    '/api/9/connections': '{"accepted":4,"dropped":0,"active":1,"idle":0}',
    '/api/9/http/requests': '{"total":44}',
    '/config/': '{"apps":{"tls":{"api_token":"tok-secret-1"}}}',
    '/welcome': '<html>Welcome</html>',
  };
  const archive = tar({ 'nginx/nginx.conf': 'proxy_pass http://u:pa55@app;\n', 'nginx/.htpasswd': 'a:b\n', 'nginx/mime.types': 'types {}\n' });
  const server = http.createServer((request, response) => {
    auths.push(request.headers.authorization);
    const url = request.url ?? '';
    if (url.startsWith('/containers/json')) return response.writeHead(200).end(JSON.stringify([{ Id: 'c1', Names: ['/web'], State: 'running', Labels: {} }]));
    if (url.startsWith('/containers/c1/archive')) return response.writeHead(200).end(archive);
    if (url === '/denied') return response.writeHead(401).end('login required');
    const body = bodies[url];
    return body === undefined ? response.writeHead(404).end('nothing here') : response.writeHead(200).end(body);
  });

  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    server.close();
  });

  const status = (engine: string, path = '', patch: Record<string, unknown> = {}, secret = {}) => readProxyStatus(config({ engine, statusUrl: `${base}${path}`, ...patch }), secret, NOW);

  it('reads every engine', async () => {
    expect((await status('nginx', '/stub_status')).reading?.requests).toBe(31070465);
    expect((await status('traefik')).reading).toMatchObject({ version: '3.2.0', requests: 100 });
    const caddy = (await status('caddy', '/caddy/metrics')).reading;
    expect(caddy?.backends.find((item) => item.address === '10.0.0.3:80')).toMatchObject({ up: false, active: 1 });
    expect((await status('haproxy')).reading?.requests).toBe(400);
    expect((await status('apache')).reading?.requests).toBe(500);
    expect((await status('envoy')).reading).toMatchObject({ version: '1.32.1', uptimeSec: 9 });
    expect((await status('nginx_plus')).reading).toMatchObject({ requests: 44, accepted: 4, version: null, byClass: null });
  });

  it('says why there is no reading', async () => {
    expect(await status('nginx', '/denied')).toMatchObject({ reading: null, error: expect.stringContaining('answered 401: login required') });
    expect(await status('nginx', '/welcome')).toMatchObject({ reading: null, error: expect.stringContaining('not with the status page of nginx') });
    expect(await status('traefik', '/welcome')).toMatchObject({ reading: null });
    expect(await readProxyStatus(config({ statusUrl: 'http://127.0.0.1:1/s' }), {})).toMatchObject({ reading: null, latencyMs: null, error: expect.any(String) });
    expect(await readProxyStatus(config(), {})).toEqual({ reading: null, error: null, latencyMs: null });
  });

  it('sends the status credential', async () => {
    auths.length = 0;
    await status('nginx', '/stub_status', { statusAuth: { mode: 'basic', username: 'ops' } }, { password: 'pw' });
    expect(auths).toEqual([`Basic ${Buffer.from('ops:pw').toString('base64')}`]);
  });

  it('reads status, sites and no log for a proxy on an unnamed host', async () => {
    const record = { id: 'p1', kind: 'proxy', intervalSec: 30, credentialId: null, config: config({ statusUrl: `${base}/stub_status`, sites: [{ url: `${base}/welcome` }, { url: `${base}/missing` }] }) } as unknown as ResourceRecord;
    const read = await readProxy(record, {});
    expect(read.sites.map((site) => [site.ok, site.statusCode])).toEqual([[true, 200], [false, 404]]);
    expect(read).toMatchObject({ statusError: null, log: null, logError: null });
    expect(read.reading?.requests).toBe(31070465);
  });

  const target = (patch: Record<string, unknown>, extra: Partial<Reachable> = {}) => ({ kind: 'proxy', config: config(patch), secret: {}, docker: null, kube: null, platformSecret: {}, ...extra }) as Reachable;
  const docker = () => target({}, { docker: { host: base.replace('http', 'tcp'), socketPath: '', container: 'web', composeProject: '', composeService: '', tls: { ca: '', cert: '', serverName: '', insecure: false } } as unknown as Reachable['docker'] });

  it('shows the running configuration from an admin API, masked', async () => {
    const caddy = target({ engine: 'caddy', statusUrl: `${base}/metrics` });
    const shown = await proxyQuery('px.config', caddy, {});
    expect(JSON.stringify(shown)).not.toContain('tok-secret-1');
    const copy = await copyProxyConfig(caddy, true);
    expect(copy).toMatchObject({ source: 'admin', masked: true, files: [{ path: 'config.json' }] });
    expect((await copyProxyConfig(caddy, false)).files[0].body.toString()).toContain('tok-secret-1');
    expect(proxyConfigReadable(caddy)).toBe(true);
    expect(proxyConfigReadable(target({ engine: 'nginx' }))).toBe(false);
  });

  it('reads configuration files out of a container, hiding what is secret', async () => {
    const read = await readProxyConfig(docker());
    expect(read.files.map((file) => [file.path, file.hidden])).toEqual([['/etc/nginx/nginx.conf', false], ['/etc/nginx/.htpasswd', true]]);
    expect(read.files[0].text).toBe(`proxy_pass http://u:${MASKED}@app;\n`);
    expect(read.files[1].text).toBe('');
    await expect(proxyQuery('px.config', docker(), { file: '/etc/nginx/.htpasswd' })).rejects.toThrow('proxy.error.hiddenFile');
    await expect(proxyQuery('px.config', docker(), { file: '/etc/passwd' })).rejects.toThrow('proxy.error.noFile');
    const copy = await copyProxyConfig(docker(), true);
    expect(copy).toMatchObject({ container: 'web', leftOut: ['.htpasswd'], masked: true });
    expect(copy.files.map((file) => file.path)).toEqual(['nginx.conf', 'mime.types']);
  });

  it('answers the explorer queries from a status page', async () => {
    const haproxy = target({ engine: 'haproxy', statusUrl: base, sites: [{ url: 'http://127.0.0.1:1/' }] });
    const overview = (await proxyQuery('px.status', haproxy, {})) as { value: Record<string, unknown> };
    expect(overview.value).toMatchObject({ requests: 400, routes: 2, upstreamServers: 2, meanMs: null });
    const upstreams = (await proxyQuery('px.upstreams', haproxy, {})) as { rows: Record<string, unknown>[] };
    expect(upstreams.rows[1]).toMatchObject({ server: '10.0.0.2:80', up: false, down_for: 90 });
    const routes = (await proxyQuery('px.routes', haproxy, {})) as { rows: Record<string, unknown>[] };
    expect(routes.rows[0]).toMatchObject({ '2xx': 380, '3xx': 0 });
    const sites = (await proxyQuery('px.sites', haproxy, {})) as { rows: Record<string, unknown>[] };
    expect(sites.rows[0]).toMatchObject({ up: false, status: null, certificate_days: null, error: expect.any(String) });
    await expect(proxyQuery('px.status', target({ engine: 'nginx', statusUrl: `${base}/welcome` }), {})).rejects.toThrow('not with the status page');
  });
});

describe('requests read from the log', () => {
  const resource = { id: 'w1', kind: 'proxy', config: config({ host: 'docker', docker: { container: 'web' } }) } as unknown as ResourceRecord;
  const lines = (at: number) =>
    [
      ['10.0.0.9', 'GET /orders/1 HTTP/1.1', 200],
      ['10.0.0.9', 'GET /orders/2 HTTP/1.1', 502],
      ['198.51.100.2', 'POST /login HTTP/1.1', 401],
    ].map(([ip, request, code]) => ({ at, text: JSON.stringify({ remote_addr: ip, request, status: code, msec: at / 1000, http_user_agent: 'curl/8' }) }));
  const page = (entries: unknown[], extra: Record<string, unknown> = {}) => ({ entries, truncated: false, origin: 'docker', notes: [], ...extra }) as unknown as Awaited<ReturnType<typeof readLogs>>;

  it('keeps only the hits inside the window and reports why nothing was read', async () => {
    vi.mocked(readLogs).mockResolvedValueOnce(page([...lines(NOW), ...lines(NOW - 3_600_000), { at: NOW, text: 'worker started' }]));
    const log = await readWebLog(resource, { from: NOW - 60_000, to: NOW });
    expect(log).toMatchObject({ lines: 7, unread: 1, error: null });
    expect(log.hits).toHaveLength(3);
    vi.mocked(readLogs).mockResolvedValueOnce(page([], { notes: [{ error: 'no permission' }] }));
    expect(await readWebLog(resource, { from: 0, to: 1 })).toMatchObject({ error: 'no permission', hits: [] });
    vi.mocked(readLogs).mockRejectedValueOnce(new Error('daemon away'));
    expect(await readWebLog(resource, { from: 0, to: 1 })).toMatchObject({ error: expect.stringContaining('daemon away') });
    expect(await readWebLog({ ...resource, config: config() } as ResourceRecord, { from: 0, to: 1 })).toMatchObject({ error: 'weblog.error.noLogs' });
  });

  it('continues where the last read ended, within five minutes', () => {
    expect(nextLogWindow('w9', NOW, 30)).toEqual({ from: NOW - 60_000, to: NOW });
    noteLogWindow('w9', NOW);
    expect(nextLogWindow('w9', NOW + 90_000, 30)).toEqual({ from: NOW, to: NOW + 90_000 });
    expect(nextLogWindow('w9', NOW + 3_600_000, 30).from).toBe(NOW + 3_600_000 - 60_000);
  });

  it('answers each request query', async () => {
    vi.mocked(readLogs).mockImplementation(async () => page(lines(Date.now() - 1000)));
    const ask = async (id: string, params: Record<string, string> = {}) => (await requestQuery(id, { resource } as Reachable, params)) as { rows: Record<string, unknown>[]; truncated: boolean };
    expect((await ask('req.recent', { path: '/orders/:id', status: '5xx' })).rows).toEqual([expect.objectContaining({ path: '/orders/2', status: 502, client: '10.0.0.9' })]);
    expect((await ask('req.recent', { limit: '1' })).truncated).toBe(true);
    expect((await ask('req.paths')).rows[0]).toMatchObject({ method: 'GET', path: '/orders/:id', requests: 2, '5xx': 1 });
    expect((await ask('req.clients')).rows[0]).toMatchObject({ client: '10.0.0.9', requests: 2, agents: 'curl' });
    expect((await ask('req.agents')).rows).toEqual([expect.objectContaining({ kind: 'library', name: 'curl', requests: 3, '4xx': 1 })]);
    expect((await ask('req.statuses')).rows.reduce((total, row) => total + Number(row.total), 0)).toBe(3);
  });

  it('asks for the log once per proxy reading', async () => {
    vi.mocked(readLogs).mockReset();
    vi.mocked(readLogs).mockResolvedValue(page(lines(Date.now() - 1000)));
    const read = await readProxy({ ...resource, id: 'w2', intervalSec: 30, credentialId: null } as ResourceRecord, {});
    expect(readLogs).toHaveBeenCalledTimes(1);
    expect(read.log).toMatchObject({ windowSec: 60, delaySec: 0, truncated: false, summary: { requests: 3 } });
  });

  it('reads as far behind as the lines need to arrive, and nowhere else at every reading', async () => {
    const PLACES = { aws: { region: 'eu-central-1', cluster: 'shop', name: 'edge' }, azure: { subscription: 's', group: 'shop', name: 'edge' }, gce: { project: 'acme', zone: 'europe-west1-b', instance: 'edge', disks: [] } };
    const asked = async (host: string) => {
      vi.mocked(readLogs).mockReset();
      vi.mocked(readLogs).mockImplementation(async (_resource, query) => page(lines(query.to - 1_000)));
      const before = Date.now();
      const read = await readProxy({ ...resource, id: `late-${host}`, intervalSec: 60, credentialId: null, config: config({ host, ...PLACES }) } as ResourceRecord, {});
      const [, query] = vi.mocked(readLogs).mock.calls[0] ?? [];
      return { log: read.log, behind: query ? Math.round((before - query.to) / 1000) : null };
    };
    expect(await asked('aws_ecs')).toMatchObject({ behind: 30, log: { windowSec: 60, delaySec: 30, summary: { requests: 3 } } });
    expect(await asked('azure_container_app')).toMatchObject({ behind: 300, log: { delaySec: 300, summary: { requests: 3 } } });
    expect(await asked('gce')).toEqual({ behind: null, log: null });
    expect(await asked('aws_ec2')).toEqual({ behind: null, log: null });
  });
});
