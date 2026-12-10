import type { Connz, Jsz, LinkCounter, NatsSnapshot, Varz } from '@/core/nats/monitor';
import { connzSchema, jszSchema, linksOf, varzSchema } from '@/core/nats/monitor';
import type { NatsConfig, NatsSecret } from '@/core/resources/kinds';
import type { HttpAuth, TlsMaterial } from '@/services/net/http';
import { httpJson } from '@/services/net/http';
import { isPublicHost } from '@/services/net/address';
import { describeError } from '@/core/format/errors';

/** How to reach the monitoring port: its address, the reverse proxy's authentication if it has one, and TLS for an https port. */
export interface MonitorAccess {
  base: string;
  auth: HttpAuth;
  tls: TlsMaterial;
}

export function monitorAccess(config: NatsConfig, secret: NatsSecret): MonitorAccess {
  const { monitorAuth: auth, monitorTls: tls } = config;
  return {
    base: config.monitorUrl,
    auth:
      auth.mode === 'basic'
        ? { mode: 'basic', username: auth.username, password: secret.monitorPassword ?? '' }
        : auth.mode === 'bearer'
          ? { mode: 'bearer', token: secret.monitorToken ?? '' }
          : auth.mode === 'header'
            ? { mode: 'header', name: auth.headerName, value: secret.monitorHeader ?? '' }
            : { mode: 'none' },
    tls: { ca: tls.ca, cert: tls.cert, key: secret.monitorKey, serverName: tls.serverName, insecure: tls.insecure },
  };
}

/** Read one NATS monitoring endpoint. They are HTTP GETs; NATS itself asks for no credentials, a proxy in front of it may. */
async function getJson(access: MonitorAccess, path: string, timeoutMs = 6_000): Promise<unknown> {
  const url = new URL(path, access.base.endsWith('/') ? access.base : `${access.base}/`);
  return httpJson(url.toString(), { auth: access.auth, tls: access.tls, timeoutMs });
}

export async function collectNats(config: NatsConfig, secret: NatsSecret = {}): Promise<NatsSnapshot> {
  const started = Date.now();
  const access = monitorAccess(config, secret);
  const account = config.account ? `&acc=${encodeURIComponent(config.account)}` : '';

  const varzRaw = await getJson(access, 'varz');
  const latencyMs = Date.now() - started;
  const varz: Varz = varzSchema.parse(varzRaw);

  const wantsRoutes = varz.routes > 0;
  const wantsGateways = Boolean(varz.gateway?.name);
  const wantsLeafs = varz.leafnodes > 0;
  const [jszRaw, connzRaw, health, monitorPublic, routezRaw, gatewayzRaw, leafzRaw] = await Promise.all([
    getJson(access, `jsz?streams=true&consumers=true&config=true${account}`, 10_000).catch(() => null),
    getJson(access, 'connz?subs=1&limit=1024', 10_000).catch(() => null),
    getJson(access, 'healthz?js-enabled-only=true')
      .then(() => ({ ok: true as const }))
      .catch((error: Error) => ({ ok: false as const, error: error.message })),
    isPublicHost(access.base),
    wantsRoutes ? getJson(access, 'routez').catch(() => undefined) : Promise.resolve(null),
    wantsGateways ? getJson(access, 'gatewayz').catch(() => undefined) : Promise.resolve(null),
    wantsLeafs ? getJson(access, 'leafz').catch(() => undefined) : Promise.resolve(null),
  ]);

  const jsz: Jsz | null = jszRaw ? jszSchema.parse(jszRaw) : null;
  const connz: Connz | null = connzRaw ? connzSchema.parse(connzRaw) : null;
  const linksMissing = routezRaw === undefined || gatewayzRaw === undefined || leafzRaw === undefined;
  const links: LinkCounter[] | null = linksMissing ? null : wantsRoutes || wantsGateways || wantsLeafs ? linksOf({ routez: routezRaw, gatewayz: gatewayzRaw, leafz: leafzRaw }) : null;

  return {
    at: Date.now(),
    latencyMs,
    healthy: health.ok,
    healthError: health.ok ? undefined : health.error,
    varz,
    jsz,
    connz,
    links,
    monitorPublic,
  };
}

/** A quick check for the resource form: can the monitoring address be read at all. */
export async function probeMonitor(config: NatsConfig, secret: NatsSecret): Promise<{ ok: boolean; version?: string; jetstream?: boolean; error?: string }> {
  try {
    const varz = varzSchema.parse(await getJson(monitorAccess(config, secret), 'varz', 4_000));
    return { ok: true, version: varz.version, jetstream: Boolean(varz.jetstream?.config) };
  } catch (error) {
    return { ok: false, error: describeError(error) };
  }
}
