import { Resolver } from 'node:dns/promises';
import { isIP } from 'node:net';
import type { CheckOutcome } from '@/core/security/checks';
import type { HostPorts } from '@/core/security/host-ports';
import { SCANNED_PORTS, hostPortsOutcome, sharedPlatform } from '@/core/security/host-ports';
import { portsInConfig } from '@/core/security/ports';
import { isPublicHost } from '@/services/net/address';
import { dial, isTunnelled } from '@/services/net/dial';
import { httpCall } from '@/services/net/http';
import { inBatches } from '@/services/webapps/read';
import type { GatherContext } from './context';
import { scanAgent } from './context';
import { sitesOf } from './site-reads';

const PORTS_AT_ONCE = 12;
const CONNECT_MS = 2_500;
const HOSTS_MOST = 4;

export function answers(host: string, port: number, timeoutMs = CONNECT_MS): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = dial({ host, port });
    const done = (value: boolean) => {
      clearTimeout(timer);
      socket.destroy();
      resolve(value);
    };
    const timer = setTimeout(() => done(false), timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

async function isShared(host: string, context: GatherContext): Promise<boolean> {
  const names = [host];
  if (!isIP(host)) names.push(...(await new Resolver({ timeout: 3_000, tries: 1 }).resolveCname(host).catch(() => [])));
  if (sharedPlatform(names, {})) return true;
  const site = sitesOf(context.target).find((url) => new URL(url).hostname === host);
  if (!site) return false;
  return httpCall(site, { headers: { 'user-agent': scanAgent(context) }, tls: { insecure: true }, timeoutMs: 8_000, maxBytes: 1_024, cut: true })
    .then((answer) => sharedPlatform([], answer.headers))
    .catch(() => false);
}

async function scanHost(host: string, own: ReadonlySet<number>, context: GatherContext): Promise<HostPorts> {
  if (isTunnelled(host) || !(await isPublicHost(`https://${isIP(host) === 6 ? `[${host}]` : host}/`))) return { host, skipped: 'private', open: [], asked: 0 };
  if (await isShared(host, context)) return { host, skipped: 'shared', open: [], asked: 0 };
  const ports = SCANNED_PORTS.filter((item) => !own.has(item.port));
  const results = await inBatches(ports, PORTS_AT_ONCE, async (item) => ({ port: item.port, open: await answers(host, item.port) }));
  return { host, skipped: null, open: results.filter((item) => item.open).map((item) => item.port), asked: ports.length };
}

export async function portsGather(context: GatherContext, address: string | null): Promise<CheckOutcome[]> {
  const urls = address ? [address] : sitesOf(context.target);
  const hosts = [...new Set(urls.map((url) => new URL(url).hostname.replace(/^\[|\]$/g, '').toLowerCase()).filter(Boolean))].slice(0, HOSTS_MOST);
  const own = new Set(portsInConfig(context.target.config).map((item) => item.port));
  return [hostPortsOutcome(await inBatches(hosts, 2, (host) => scanHost(host, own, context)))];
}
