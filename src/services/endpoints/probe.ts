import type { EndpointProbe } from '@/core/endpoints/derive';
import { schemeOf, statusMatches } from '@/core/endpoints/derive';
import type { EndpointConfig, EndpointSecret } from '@/core/resources/kinds';
import { dial } from '@/services/net/dial';
import type { HttpAuth } from '@/services/net/http';
import { httpCall } from '@/services/net/http';
import { describeError } from '@/core/format/errors';

function tcpProbe(target: string, timeoutMs: number): Promise<EndpointProbe> {
  const url = new URL(target);
  const started = Date.now();
  return new Promise((resolve) => {
    const socket = dial({ host: url.hostname.replace(/^\[|\]$/g, ''), port: Number(url.port) });
    const finish = (error: string | null) => {
      socket.destroy();
      resolve({ at: started, ok: error === null, latencyMs: error === null ? Date.now() - started : null, statusCode: null, error, certificate: null });
    };
    socket.setTimeout(timeoutMs, () => finish(`No connection to ${url.host} within ${timeoutMs} ms.`));
    socket.once('connect', () => finish(null));
    socket.once('error', (error) => finish(describeError(error)));
  });
}

export function authOf(config: EndpointConfig, secret: EndpointSecret): HttpAuth {
  switch (config.auth.mode) {
    case 'basic':
      return { mode: 'basic', username: config.auth.username, password: secret.password ?? '' };
    case 'bearer':
      return { mode: 'bearer', token: secret.token ?? '' };
    case 'header':
      return { mode: 'header', name: config.auth.headerName, value: secret.header ?? '' };
    default:
      return { mode: 'none' };
  }
}

/** One check: an HTTP(S) request judged by its status and, optionally, its body, or a TCP connection. */
export async function probeEndpoint(config: EndpointConfig, secret: EndpointSecret): Promise<EndpointProbe> {
  if (schemeOf(config.target) === 'tcp') return tcpProbe(config.target, config.timeoutMs);
  const at = Date.now();
  try {
    const result = await httpCall(config.target, {
      method: config.method,
      headers: Object.fromEntries(config.headers.map((header) => [header.name.toLowerCase(), header.value])),
      auth: authOf(config, secret),
      tls: { ca: config.tls.ca, cert: config.tls.cert, key: secret.key, serverName: config.tls.serverName, insecure: config.tls.insecure },
      timeoutMs: config.timeoutMs,
      maxBytes: 4 * 1024 * 1024,
    });
    const statusOk = statusMatches(config.expectStatus, result.status);
    const bodyOk = !config.bodyContains || result.body.includes(config.bodyContains);
    const error = !statusOk ? `Answered ${result.status}, expected ${config.expectStatus}.` : !bodyOk ? 'The answer does not contain the expected text.' : null;
    return { at, ok: error === null, latencyMs: result.latencyMs, statusCode: result.status, error, certificate: result.certificate };
  } catch (error) {
    return { at, ok: false, latencyMs: null, statusCode: null, error: describeError(error), certificate: null };
  }
}
