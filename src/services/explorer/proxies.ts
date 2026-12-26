import { describeError } from '@/core/format/errors';
import type { ExplorerResult } from '@/core/explorer/catalog';
import { CLASSES, latencyUnit } from '@/core/proxies/table';
import type { ProxyConfig, ProxySecret } from '@/core/resources/kinds';
import { probeEndpoint } from '@/services/endpoints/probe';
import type { Reachable } from '@/services/hosts/access';
import { readProxyConfig } from '@/services/proxies/config';
import { siteCheck } from '@/services/proxies/monitor';
import { readProxyStatus } from '@/services/proxies/status';

export async function proxyQuery(id: string, target: Reachable, params: Record<string, string>): Promise<ExplorerResult> {
  const config = target.config as ProxyConfig;
  if (id === 'px.config') {
    const read = await readProxyConfig(target);
    const wanted = params.file?.trim();
    if (!wanted && read.files.length !== 1) {
      return {
        type: 'table',
        columns: [{ key: 'file', unit: 'code' }, { key: 'size', unit: 'bytes' }, { key: 'lines', unit: 'number' }, { key: 'hidden', unit: 'bool' }],
        rows: read.files.map((file) => ({ file: file.path, size: file.size, lines: file.hidden ? null : file.text.split('\n').length, hidden: file.hidden })),
        truncated: read.skipped > 0,
        note: 'explorer.note.proxyConfig',
      };
    }
    const file = read.files.find((item) => item.path === wanted) ?? (wanted ? undefined : read.files[0]);
    if (!file) throw new Error('proxy.error.noFile');
    if (file.hidden) throw new Error('proxy.error.hiddenFile');
    return { type: 'text', name: file.path, text: file.text, note: 'explorer.note.proxyConfig' };
  }
  if (id === 'px.sites') {
    const rows = await Promise.all(
      config.sites.map(async (site) => {
        try {
          const probe = await probeEndpoint(siteCheck(config, site), {});
          return { site: site.url, up: probe.ok, status: probe.statusCode, latency_ms: probe.latencyMs, expected: site.expectStatus, certificate_until: probe.certificate?.validTo ?? null, certificate_days: probe.certificate ? Math.floor((probe.certificate.validTo - Date.now()) / 86_400_000) : null, issuer: probe.certificate?.issuer ?? null, error: probe.error };
        } catch (error) {
          return { site: site.url, up: false, status: null, latency_ms: null, expected: site.expectStatus, certificate_until: null, certificate_days: null, issuer: null, error: describeError(error) };
        }
      }),
    );
    return { type: 'table', columns: [{ key: 'site', unit: 'code' }, { key: 'up', unit: 'bool' }, { key: 'status', unit: 'number' }, { key: 'latency_ms', unit: 'ms' }, { key: 'expected', unit: 'code' }, { key: 'certificate_until', unit: 'time' }, { key: 'certificate_days', unit: 'number' }, { key: 'issuer' }, { key: 'error' }], rows };
  }
  const { reading, error, latencyMs } = await readProxyStatus(config, target.secret as ProxySecret);
  if (!reading) throw new Error(error ?? 'proxy.error.noStatus');
  switch (id) {
    case 'px.status': {
      const { routes, backends, durationMs } = reading;
      const shown = Object.fromEntries(Object.entries(reading).filter(([key]) => !['routes', 'backends', 'buckets', 'durationMs'].includes(key)));
      return { type: 'json', value: { ...shown, meanMs: durationMs && durationMs.count > 0 ? durationMs.sum / durationMs.count : null, routes: routes.length, upstreamServers: backends.length, answeredInMs: latencyMs } };
    }
    case 'px.upstreams':
      return {
        type: 'table',
        columns: [{ key: 'pool', unit: 'code' }, { key: 'server', unit: 'code' }, { key: 'up', unit: 'bool' }, { key: 'state' }, { key: 'active', unit: 'number' }, { key: 'requests', unit: 'number' }, { key: 'failures', unit: 'number' }, { key: 'mean_ms', unit: 'ms' }, { key: 'weight', unit: 'number' }, { key: 'down_for', unit: 'seconds' }],
        rows: reading.backends.map((item) => ({ pool: item.pool, server: item.address, up: item.up, state: item.state, active: item.active, requests: item.requests, failures: item.failures, mean_ms: item.meanMs, weight: item.weight, down_for: item.downSec })),
        note: 'explorer.note.sinceStart',
      };
    case 'px.routes':
      return {
        type: 'table',
        columns: [{ key: 'level' }, { key: 'name', unit: 'code' }, { key: 'requests', unit: 'number' }, ...CLASSES.map((key) => ({ key, unit: 'number' as const })), { key: 'bytes_out', unit: 'bytes' }, { key: 'mean_ms', unit: latencyUnit }, { key: 'sessions', unit: 'number' }, { key: 'limit', unit: 'number' }],
        rows: reading.routes.map((item) => ({ level: item.level, name: item.name, requests: item.requests, ...Object.fromEntries(CLASSES.map((key) => [key, item.byClass[key] ?? null])), bytes_out: item.bytesOut, mean_ms: item.meanMs, sessions: item.sessions, limit: item.limit })),
        note: 'explorer.note.sinceStart',
      };
    default:
      throw new Error(`Unknown proxy query ${id}`);
  }
}
