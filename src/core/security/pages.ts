import type { Severity } from '../rules/types';
import type { HeaderBag } from '../web/headers';
import { absolute, attributes } from '../web/html';
import { registeredDomain } from './domains';
import type { Leak, TokenProblem } from './leaks';
import { leaksIn, tokenProblems } from './leaks';
import type { FoundLibrary, ScriptText } from './libraries';
import { librariesIn } from './libraries';

export interface PageScript {
  url: string;
  integrity: boolean;
}

export interface PageForm {
  action: string;
  method: string;
  password: boolean;
  names: string[];
}

export interface MixedPart {
  url: string;
  active: boolean;
}

export interface PageParts {
  scripts: PageScript[];
  styles: PageScript[];
  forms: PageForm[];
  mixed: MixedPart[];
  inline: string[];
  queries: { path: string; names: string[] }[];
}

const MOST = 200;

export function pageParts(html: string, base: string): PageParts {
  const text = html.replace(/<!--[\s\S]*?-->/g, '');
  const secure = base.startsWith('https:');
  const parts: PageParts = { scripts: [], styles: [], forms: [], mixed: [], inline: [], queries: [] };
  const mixed = (value: string | undefined, active: boolean) => {
    if (secure && value && /^http:\/\//i.test(value.trim()) && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])/i.test(value.trim()) && parts.mixed.length < MOST) parts.mixed.push({ url: value.trim().slice(0, 300), active });
  };
  for (const match of text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const attrs = attributes(match[1]);
    if (attrs.src) {
      mixed(attrs.src, true);
      const url = absolute(attrs.src, base);
      if (url && parts.scripts.length < MOST) parts.scripts.push({ url, integrity: Boolean(attrs.integrity) });
    } else if (match[2].trim()) parts.inline.push(match[2]);
  }
  for (const match of text.matchAll(/<link\b([^>]*)>/gi)) {
    const attrs = attributes(match[1]);
    if (!/\bstylesheet\b/i.test(attrs.rel ?? '') || !attrs.href) continue;
    mixed(attrs.href, true);
    const url = absolute(attrs.href, base);
    if (url && parts.styles.length < MOST) parts.styles.push({ url, integrity: Boolean(attrs.integrity) });
  }
  for (const match of text.matchAll(/<(iframe|object|embed)\b([^>]*)>/gi)) mixed(attributes(match[2]).src ?? attributes(match[2]).data, true);
  for (const match of text.matchAll(/<(img|audio|video|source)\b([^>]*)>/gi)) mixed(attributes(match[2]).src, false);
  for (const match of text.matchAll(/<form\b([^>]*)>([\s\S]*?)(?:<\/form>|$)/gi)) {
    const attrs = attributes(match[1]);
    const inputs = [...match[2].matchAll(/<(?:input|textarea|select)\b([^>]*)>/gi)].map((input) => attributes(input[1]));
    const action = absolute(attrs.action || base, base) ?? base;
    if (parts.forms.length < MOST) parts.forms.push({ action, method: (attrs.method ?? 'get').toLowerCase(), password: inputs.some((input) => (input.type ?? '').toLowerCase() === 'password'), names: inputs.map((input) => input.name ?? '').filter(Boolean).slice(0, 20) });
  }
  const own = new URL(base).origin;
  const queries = new Map<string, Set<string>>();
  for (const match of text.matchAll(/<a\b([^>]*)>/gi)) {
    const url = absolute(attributes(match[1]).href ?? '', base);
    if (!url) continue;
    const place = new URL(url);
    if (place.origin !== own || !place.search) continue;
    const names = queries.get(place.pathname) ?? new Set<string>();
    for (const name of place.searchParams.keys()) names.add(name);
    if (queries.size < 20 || queries.has(place.pathname)) queries.set(place.pathname, names);
  }
  for (const form of parts.forms) {
    const place = new URL(form.action);
    if (form.method === 'get' && !form.password && place.origin === own && form.names.length) queries.set(place.pathname, new Set([...(queries.get(place.pathname) ?? []), ...form.names]));
  }
  parts.queries = [...queries.entries()].map(([path, names]) => ({ path, names: [...names].slice(0, 12) }));
  return parts;
}

function siteOf(host: string): string {
  return registeredDomain(host) ?? host;
}

export function sameSite(a: string, b: string): boolean {
  const left = new URL(a).hostname;
  const right = new URL(b).hostname;
  return left === right || left.endsWith(`.${right}`) || right.endsWith(`.${left}`) || siteOf(left) === siteOf(right);
}

const EVERGREEN = /(^|\.)(googletagmanager\.com|google-analytics\.com|google\.com|gstatic\.com|googleapis\.com|recaptcha\.net|js\.stripe\.com|paypal\.com|connect\.facebook\.net|hotjar\.com|clarity\.ms|intercom\.io|intercomcdn\.com|hs-scripts\.com|hcaptcha\.com|challenges\.cloudflare\.com|cloudflareinsights\.com|segment\.com|licdn\.com|twitter\.com|x\.com|tiktok\.com|sentry-cdn\.com)$/i;

export function pinnable(url: string): boolean {
  const { hostname } = new URL(url);
  return !EVERGREEN.test(hostname) && !/^fonts\./i.test(hostname);
}

function headerText(headers: HeaderBag, name: string): string {
  const value = headers[name];
  return (Array.isArray(value) ? value.join(', ') : (value ?? '')).trim();
}

const SESSION = /sess|auth|token|jwt|sid|login|remember/i;

export interface CacheProblem {
  what: 'session' | 'login';
  value: string;
}

export function cacheProblem(headers: HeaderBag, login: boolean): CacheProblem | null {
  const control = headerText(headers, 'cache-control');
  const cookies = headers['set-cookie'];
  const names = (Array.isArray(cookies) ? cookies : cookies ? [cookies] : []).map((cookie) => cookie.split('=')[0].trim());
  const shared = /\bpublic\b|\bs-maxage=[1-9]/i.test(control) && !/\bprivate\b|\bno-store\b/i.test(control);
  if (shared && names.some((name) => SESSION.test(name))) return { what: 'session', value: control };
  if (login && !/\bno-store\b|\bno-cache\b|\bprivate\b/i.test(control)) return { what: 'login', value: control };
  return null;
}

const INTERNAL_URL = /https?:\/\/(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(?::\d+)?/g;
const INTERNAL_NAME = /https?:\/\/[\w.-]+\.(?:svc\.cluster\.local|internal|corp|lan|intra)(?::\d+)?/gi;
const INTERNAL_HEADERS = ['x-backend-server', 'x-backend', 'x-upstream', 'x-real-server', 'x-served-by-host', 'x-host', 'x-node', 'location', 'content-location', 'via'];
const INTERNAL_VALUE = /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b|[\w.-]+\.(?:svc\.cluster\.local|internal)\b/i;

export function internalNames(headers: HeaderBag, texts: readonly string[]): string[] {
  const found = new Set<string>();
  for (const name of INTERNAL_HEADERS) {
    const hit = INTERNAL_VALUE.exec(headerText(headers, name))?.[0];
    if (hit) found.add(`${name}: ${hit}`);
  }
  for (const text of texts) for (const pattern of [INTERNAL_URL, INTERNAL_NAME]) for (const match of text.matchAll(pattern)) if (found.size < 30) found.add(match[0]);
  return [...found];
}

const DEFAULT_PAGES: readonly { product: string; pattern: RegExp }[] = [
  { product: 'nginx', pattern: /<title>Welcome to (nginx|OpenResty)!?<\/title>/i },
  { product: 'Apache', pattern: /<h1>It works!<\/h1>|<title>Apache2 (Ubuntu|Debian) Default Page|Test Page for the Apache HTTP Server/i },
  { product: 'IIS', pattern: /<title>IIS Windows( Server)?<\/title>/i },
  { product: 'Tomcat', pattern: /<title>Apache Tomcat\/[\d.]+<\/title>/i },
  { product: 'Caddy', pattern: /<title>Caddy works!<\/title>/i },
  { product: 'Laravel', pattern: /<title>Laravel<\/title>[\s\S]{0,4000}laravel\.com\/docs/i },
  { product: 'Django', pattern: /The install worked successfully! Congratulations!/i },
  { product: 'Spring', pattern: /<h1>Whitelabel Error Page<\/h1>/i },
  { product: 'Next.js', pattern: /Get started by editing[\s\S]{0,200}(app|pages)\/(page|index)\.[jt]sx?/i },
];

export function defaultPage(body: string): string | null {
  return DEFAULT_PAGES.find((item) => item.pattern.test(body))?.product ?? null;
}

export interface FormProblem {
  action: string;
  problem: 'plain' | 'get';
}

function formProblem(form: PageForm): FormProblem[] {
  if (form.action.startsWith('http:')) return [{ action: form.action, problem: 'plain' }];
  return form.method === 'get' ? [{ action: form.action, problem: 'get' }] : [];
}

export interface PageFindings {
  html: boolean;
  scripts: { foreign: string[]; unpinned: string[]; login: boolean };
  forms: FormProblem[];
  mixed: MixedPart[];
  cache: CacheProblem | null;
  internal: string[];
  tokens: TokenProblem[];
  leaks: Leak[];
  libraries: FoundLibrary[];
  standard: string | null;
  read: number;
  queries: PageParts['queries'];
}

export interface PageInput {
  url: string;
  headers: HeaderBag;
  body: string;
  scripts: readonly ScriptText[];
  now: number;
}

export function isHtml(headers: HeaderBag, body: string): boolean {
  return /html/i.test(headerText(headers, 'content-type')) || /^\s*(<!doctype html|<html)/i.test(body);
}

export function ownScripts(html: string, base: string, most: number): string[] {
  const { origin } = new URL(base);
  return [...new Set(pageParts(html, base).scripts.map((script) => script.url).filter((url) => new URL(url).origin === origin))].slice(0, most);
}

const NO_PARTS: PageParts = { scripts: [], styles: [], forms: [], mixed: [], inline: [], queries: [] };

export function pageFindings(input: PageInput): PageFindings {
  const html = isHtml(input.headers, input.body);
  const parts = html ? pageParts(input.body, input.url) : NO_PARTS;
  const login = parts.forms.some((form) => form.password);
  const foreign = [...parts.scripts, ...parts.styles].filter((script) => !sameSite(script.url, input.url));
  const cookies = input.headers['set-cookie'];
  const texts = [{ where: new URL(input.url).pathname, text: input.body }, ...input.scripts.filter((script) => script.body).map((script) => ({ where: new URL(script.url).pathname, text: script.body ?? '' }))];
  const read = new Set(input.scripts.map((script) => script.url));
  const known: ScriptText[] = [...input.scripts, ...parts.scripts.filter((script) => !read.has(script.url)).map((script) => ({ url: script.url, body: null })), ...parts.inline.map((body) => ({ url: input.url, body }))];
  return {
    html,
    scripts: { foreign: foreign.map((script) => script.url), unpinned: foreign.filter((script) => !script.integrity && pinnable(script.url)).map((script) => script.url), login },
    forms: parts.forms.filter((form) => form.password).flatMap(formProblem),
    mixed: parts.mixed,
    cache: cacheProblem(input.headers, login),
    internal: internalNames(input.headers, texts.map((item) => item.text)),
    tokens: [...texts.flatMap((item) => tokenProblems(item.text, item.where, input.now)), ...(Array.isArray(cookies) ? cookies : cookies ? [cookies] : []).flatMap((cookie) => tokenProblems(cookie, `cookie ${cookie.split('=')[0].trim()}`, input.now))],
    leaks: texts.flatMap((item) => leaksIn(item.text, item.where)).slice(0, 50),
    libraries: librariesIn(known),
    standard: defaultPage(input.body),
    read: texts.length,
    queries: parts.queries,
  };
}

export function scriptSeverity(findings: Pick<PageFindings, 'scripts'>): Severity {
  return findings.scripts.login ? 'WARN' : 'INFO';
}
