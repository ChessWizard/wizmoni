const HOST = /^(?:\*\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const IPV6 = /^\[[0-9a-f:.]+\]$/;
const LOCAL = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\]|(?:[a-z0-9-]+\.)+(?:localhost|test))$/;
const USUAL_PORT: Record<string, string> = { http: '80', https: '443' };

interface OriginParts {
  scheme: 'http' | 'https';
  host: string;
  port: string;
}

function readOrigin(value: string): OriginParts | null {
  const match = /^(https?):\/\/(\[[^\]]+\]|[^/:?#@\s]+)(?::(\d{1,5}|\*))?\/?$/i.exec(value.trim());
  if (!match) return null;
  const scheme = match[1].toLowerCase() as OriginParts['scheme'];
  const host = match[2].toLowerCase();
  if (!HOST.test(host) && !IPV6.test(host)) return null;
  if (match[3] && match[3] !== '*' && (Number(match[3]) < 1 || Number(match[3]) > 65_535)) return null;
  const port = match[3] && match[3] !== USUAL_PORT[scheme] ? match[3] : '';
  return { scheme, host, port };
}

/** Clean an allowed address such as `https://acme.com`, `https://*.acme.com` or `http://localhost:*`; null when it is not one. */
export function normalizeOrigin(value: string): string | null {
  const parts = readOrigin(value);
  if (!parts) return null;
  if (parts.host.startsWith('*.') && parts.host.split('.').length < 3) return null;
  if (parts.port === '*' && !LOCAL.test(parts.host)) return null;
  return `${parts.scheme}://${parts.host}${parts.port ? `:${parts.port}` : ''}`;
}

export function originAllowed(origin: string | null | undefined, allowed: readonly string[]): boolean {
  const given = origin ? readOrigin(origin) : null;
  if (!given || given.host.startsWith('*.') || given.port === '*') return false;
  return allowed.some((item) => {
    const rule = readOrigin(item);
    if (!rule || rule.scheme !== given.scheme) return false;
    if (rule.port !== '*' && rule.port !== given.port) return false;
    return rule.host.startsWith('*.') ? given.host.endsWith(rule.host.slice(1)) && given.host.length > rule.host.length - 1 : rule.host === given.host;
  });
}

export function plainOrigin(origin: string): boolean {
  const parts = readOrigin(origin);
  return parts !== null && parts.scheme === 'http' && !LOCAL.test(parts.host);
}
