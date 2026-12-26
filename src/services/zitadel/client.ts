import type { ZitadelConfig, ZitadelSecret } from '@/core/resources/kinds';
import type { HttpOptions, HttpResult } from '@/services/net/http';
import { httpCall, httpToFile } from '@/services/net/http';

export class ZitadelError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
  ) {
    super(message);
    this.name = 'ZitadelError';
  }
}

function joined(base: string, path: string): string {
  const url = new URL(base);
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}${path}`;
}

export function zitadelAddress(config: ZitadelConfig, path: string): string {
  return joined(config.hosting === 'self_hosted' && config.internalUrl ? config.internalUrl : config.url, path);
}

export function zitadelOptions(config: ZitadelConfig, secret: ZitadelSecret, extra: Partial<HttpOptions> = {}): HttpOptions {
  const issuer = new URL(config.url);
  const inside = config.hosting === 'self_hosted' && Boolean(config.internalUrl);
  return {
    timeoutMs: config.timeoutMs,
    maxBytes: 32 * 1024 * 1024,
    tls: { ca: config.tls.ca, cert: config.tls.cert, key: secret.key, serverName: config.tls.serverName, insecure: config.tls.insecure },
    ...extra,
    headers: { ...(inside ? { host: issuer.host, 'x-zitadel-instance-host': issuer.host, 'x-forwarded-proto': issuer.protocol.replace(':', '') } : {}), ...extra.headers },
  };
}

export function zitadelGet(config: ZitadelConfig, secret: ZitadelSecret, path: string, extra: Partial<HttpOptions> = {}): Promise<HttpResult> {
  return httpCall(zitadelAddress(config, path), zitadelOptions(config, secret, extra));
}

function reasonOf(body: string): string {
  try {
    const parsed = JSON.parse(body) as { message?: string; error_description?: string; error?: string };
    return parsed.message ?? parsed.error_description ?? parsed.error ?? '';
  } catch {
    return body.trim().replace(/\s+/g, ' ').slice(0, 160);
  }
}

export async function zitadelApi<T>(config: ZitadelConfig, secret: ZitadelSecret, path: string, body?: unknown): Promise<T> {
  if (!secret.token) throw new ZitadelError('zitadel.error.token', null);
  const answer = await httpCall(
    zitadelAddress(config, path),
    zitadelOptions(config, secret, { method: body === undefined ? 'GET' : 'POST', auth: { mode: 'bearer', token: secret.token }, headers: { accept: 'application/json', ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }),
  );
  if (answer.status < 200 || answer.status >= 300) {
    const reason = reasonOf(answer.body);
    throw new ZitadelError(`${path} answered ${answer.status}${reason ? `: ${reason}` : ''}`, answer.status);
  }
  return (answer.body ? JSON.parse(answer.body) : {}) as T;
}

export async function zitadelRpc<T>(config: ZitadelConfig, secret: ZitadelSecret, method: string, body: unknown): Promise<T> {
  if (!secret.token) throw new ZitadelError('zitadel.error.token', null);
  const answer = await httpCall(
    zitadelAddress(config, `/${method}`),
    zitadelOptions(config, secret, { method: 'POST', auth: { mode: 'bearer', token: secret.token }, headers: { accept: 'application/json', 'content-type': 'application/json', 'connect-protocol-version': '1' }, body: JSON.stringify(body) }),
  );
  if (answer.status === 404) throw new ZitadelError('zitadel.error.version', 404);
  if (answer.status < 200 || answer.status >= 300) {
    const reason = reasonOf(answer.body);
    throw new ZitadelError(`${method.split('/').pop()} answered ${answer.status}${reason ? `: ${reason}` : ''}`, answer.status);
  }
  return (answer.body ? JSON.parse(answer.body) : {}) as T;
}

const EXPORT_MINUTES = 30;

export async function zitadelExport(config: ZitadelConfig, secret: ZitadelSecret, wanted: { organizations: readonly string[]; passwords: boolean; otp: boolean }, file: string): Promise<{ bytes: number }> {
  if (!secret.token) throw new ZitadelError('zitadel.error.token', null);
  const timeout = `${EXPORT_MINUTES * 60}s`;
  const answer = await httpToFile(zitadelAddress(config, '/admin/v1/export'), file, {
    ...zitadelOptions(config, secret, {
      method: 'POST',
      auth: { mode: 'bearer', token: secret.token },
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({ orgIds: wanted.organizations, withPasswords: wanted.passwords, withOtp: wanted.otp, responseOutput: true, timeout }),
    }),
    timeoutMs: EXPORT_MINUTES * 60_000,
    before: '{"dataOrgs":',
    after: `,"timeout":"${timeout}"}\n`,
  });
  if (answer.status < 200 || answer.status >= 300) {
    const reason = reasonOf(answer.body);
    throw new ZitadelError(`/admin/v1/export answered ${answer.status}${reason ? `: ${reason}` : ''}`, answer.status);
  }
  return { bytes: answer.bytes };
}

export interface ListAnswer<T> {
  details?: { totalResult?: string | number };
  result?: T[];
  sessions?: T[];
  organizations?: T[];
}

export function totalOf(answer: ListAnswer<unknown>): number {
  const total = Number(answer.details?.totalResult ?? 0);
  return Number.isFinite(total) ? total : 0;
}
