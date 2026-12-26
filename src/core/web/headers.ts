import type { Severity } from '../rules/types';

export const HEADER_CHECKS = ['hsts', 'csp', 'nosniff', 'frame', 'referrer', 'permissions', 'cookies', 'cors', 'server', 'poweredBy'] as const;
export type HeaderCheckId = (typeof HEADER_CHECKS)[number];

export type HeaderState = 'ok' | 'weak' | 'missing';

export interface HeaderCheck {
  id: HeaderCheckId;
  state: HeaderState;
  value: string;
  severity: Severity;
  detail: string;
}

export type HeaderBag = Record<string, string | string[] | undefined>;

function one(headers: HeaderBag, name: string): string {
  const value = headers[name];
  return (Array.isArray(value) ? value.join(', ') : (value ?? '')).trim();
}

function cookieProblems(headers: HeaderBag, secure: boolean): { names: string[]; missing: string[] } {
  const raw = headers['set-cookie'];
  const cookies = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const names: string[] = [];
  const missing = new Set<string>();
  for (const cookie of cookies) {
    const name = cookie.split('=')[0].trim();
    const lacks = [...(secure && !/;\s*secure/i.test(cookie) ? ['Secure'] : []), ...(!/;\s*httponly/i.test(cookie) ? ['HttpOnly'] : []), ...(!/;\s*samesite=/i.test(cookie) ? ['SameSite'] : [])];
    if (!lacks.length) continue;
    names.push(name);
    lacks.forEach((item) => missing.add(item));
  }
  return { names, missing: [...missing] };
}

function directiveOf(policy: string, name: string): string | null {
  return new RegExp(`(?:^|;)\\s*${name}\\s+([^;]*)`, 'i').exec(policy)?.[1] ?? null;
}

export function checkHeaders(headers: HeaderBag, secure: boolean): HeaderCheck[] {
  const out: HeaderCheck[] = [];
  const add = (id: HeaderCheckId, state: HeaderState, value: string, severity: Severity, detail = '') => out.push({ id, state, value: value.slice(0, 300), severity, detail });

  if (secure) {
    const hsts = one(headers, 'strict-transport-security');
    const age = Number(/max-age=(\d+)/i.exec(hsts)?.[1] ?? 0);
    add('hsts', !hsts ? 'missing' : age < 15_552_000 ? 'weak' : 'ok', hsts, 'WARN', hsts && age < 15_552_000 ? 'age' : '');
  }

  const csp = one(headers, 'content-security-policy');
  const scripts = directiveOf(csp, 'script-src') ?? directiveOf(csp, 'default-src') ?? '';
  const loose = /'unsafe-eval'|(?:^|\s)\*(?:\s|$)/.test(scripts) || (/'unsafe-inline'/.test(scripts) && !/'nonce-|'sha\d{3}-|'strict-dynamic'/.test(scripts));
  add('csp', !csp ? 'missing' : loose ? 'weak' : 'ok', csp, 'WARN', csp && loose ? 'unsafe' : '');

  const nosniff = one(headers, 'x-content-type-options');
  add('nosniff', /nosniff/i.test(nosniff) ? 'ok' : 'missing', nosniff, 'INFO');

  const frame = one(headers, 'x-frame-options');
  const ancestors = /frame-ancestors\s+([^;]*)/i.exec(csp)?.[1] ?? '';
  add('frame', frame || (ancestors && !/(^|\s)\*(\s|$)/.test(ancestors)) ? 'ok' : 'missing', frame || (ancestors ? `frame-ancestors ${ancestors}` : ''), 'WARN');

  const referrer = one(headers, 'referrer-policy');
  add('referrer', !referrer ? 'missing' : /unsafe-url/i.test(referrer) ? 'weak' : 'ok', referrer, 'INFO');

  const permissions = one(headers, 'permissions-policy');
  add('permissions', permissions ? 'ok' : 'missing', permissions, 'INFO');

  const cookies = cookieProblems(headers, secure);
  if (headers['set-cookie']) add('cookies', cookies.names.length ? 'weak' : 'ok', cookies.names.join(', '), 'WARN', cookies.missing.join(', '));

  const origin = one(headers, 'access-control-allow-origin');
  if (origin) add('cors', origin === '*' && /true/i.test(one(headers, 'access-control-allow-credentials')) ? 'weak' : 'ok', origin, 'WARN');

  const server = one(headers, 'server');
  if (server) add('server', /\d+\.\d+/.test(server) ? 'weak' : 'ok', server, 'INFO');
  const powered = one(headers, 'x-powered-by') || one(headers, 'x-aspnet-version');
  if (powered) add('poweredBy', 'weak', powered, 'INFO');
  return out;
}

export function headerScore(checks: readonly HeaderCheck[]): { ok: number; total: number; problems: HeaderCheck[] } {
  const problems = checks.filter((check) => check.state !== 'ok');
  return { ok: checks.length - problems.length, total: checks.length, problems };
}
