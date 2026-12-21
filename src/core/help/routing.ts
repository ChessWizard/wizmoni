import { z } from 'zod';
import type { Language } from '../languages/model';
import { LANGUAGES, isLanguage } from '../languages/model';

export const HELP_LANGUAGE_STYLES = ['prefix', 'prefix-all', 'domain'] as const;
export type HelpLanguageStyle = (typeof HELP_LANGUAGE_STYLES)[number];

export const HELP_PAGE_STYLES = ['flat', 'section'] as const;
export type HelpPageStyle = (typeof HELP_PAGE_STYLES)[number];

export const HELP_LANGUAGE_HEADER = 'x-wizmoni-help-language';
export const PATH_SEGMENT = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
export const REQUEST_SEGMENT = /^[A-Za-z0-9._~%+-]{1,160}$/;
export const MAX_PATH_SEGMENTS = 4;
export const MAX_BASE_SEGMENTS = 3;
export const MAX_REQUEST_SEGMENTS = 8;
export const MAX_REDIRECTS = 100;
export const DEFAULT_SEARCH_PATH = 'search';

export function pathSegments(value: string): string[] {
  return value
    .trim()
    .split(/[?#]/)[0]
    .split('/')
    .filter((part) => part.length > 0);
}

export function validPagePath(value: string): boolean {
  const parts = pathSegments(value);
  return parts.length > 0 && parts.length <= MAX_PATH_SEGMENTS && parts.every((part) => PATH_SEGMENT.test(part)) && !value.includes('//');
}

export function cleanPagePath(value: string | null | undefined): string | null {
  if (!value) return null;
  const parts = pathSegments(value.toLowerCase());
  return parts.length ? parts.join('/') : null;
}

export const helpPagePathSchema = z
  .string()
  .max(200, 'help.error.path')
  .nullable()
  .default(null)
  .transform((value) => cleanPagePath(value))
  .refine((value) => value === null || validPagePath(value), { message: 'help.error.path' })
  .refine((value) => value === null || !isLanguage(pathSegments(value)[0]), { message: 'help.error.pathLanguage' });

const searchPathSchema = z
  .string()
  .trim()
  .toLowerCase()
  .transform((value) => value.replace(/^\/+|\/+$/g, ''))
  .refine((value) => PATH_SEGMENT.test(value), { message: 'help.error.searchPath' })
  .refine((value) => !isLanguage(value), { message: 'help.error.searchPath' });

const basePathSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(120, 'help.error.basePath')
  .transform((value) => {
    const parts = pathSegments(value);
    return parts.length ? `/${parts.join('/')}` : '';
  })
  .refine((value) => value === '' || (pathSegments(value).length <= MAX_BASE_SEGMENTS && pathSegments(value).every((part) => PATH_SEGMENT.test(part))), { message: 'help.error.basePath' });

function cleanFrom(value: string): string {
  const parts = pathSegments(value);
  return `/${parts.join('/')}`;
}

export const helpRedirectSchema = z.object({
  from: z
    .string()
    .trim()
    .max(300, 'help.error.redirectFrom')
    .transform(cleanFrom)
    .refine((value) => value !== '/' && pathSegments(value).length <= MAX_REQUEST_SEGMENTS && pathSegments(value).every((part) => REQUEST_SEGMENT.test(part)), { message: 'help.error.redirectFrom' }),
  to: z
    .string()
    .trim()
    .max(500, 'help.error.redirectTo')
    .refine((value) => /^https:\/\/[^\s/]+(?:\/[^\s]*)?$/.test(value) || /^\/[^\s]*$/.test(value), { message: 'help.error.redirectTo' }),
  permanent: z.boolean().default(true),
});
export type HelpRedirect = z.infer<typeof helpRedirectSchema>;

export const helpRoutingInputSchema = z
  .object({
    languageStyle: z.enum(HELP_LANGUAGE_STYLES).default('prefix'),
    pageStyle: z.enum(HELP_PAGE_STYLES).default('flat'),
    searchPath: searchPathSchema.default(DEFAULT_SEARCH_PATH),
    basePath: basePathSchema.default(''),
    redirects: z.array(helpRedirectSchema).max(MAX_REDIRECTS, 'help.error.redirects').default([]),
  })
  .superRefine((value, context) => {
    const seen = new Set<string>();
    for (const [index, redirect] of value.redirects.entries()) {
      const key = redirect.from.toLowerCase();
      if (seen.has(key)) context.addIssue({ code: 'custom', message: 'help.error.redirectDuplicate', path: ['redirects', index, 'from'] });
      seen.add(key);
      if (redirect.to.startsWith('/') && cleanFrom(redirect.to).toLowerCase() === key) context.addIssue({ code: 'custom', message: 'help.error.redirectLoop', path: ['redirects', index, 'to'] });
    }
  });
export type HelpRouting = z.infer<typeof helpRoutingInputSchema>;

export const DEFAULT_ROUTING: HelpRouting = { languageStyle: 'prefix', pageStyle: 'flat', searchPath: DEFAULT_SEARCH_PATH, basePath: '', redirects: [] };

export function routingOf(value: unknown): HelpRouting {
  const whole = helpRoutingInputSchema.safeParse(value ?? {});
  if (whole.success) return whole.data;
  const raw = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const field = <T>(schema: z.ZodType<T>, input: unknown, fallback: T): T => {
    const parsed = schema.safeParse(input);
    return parsed.success ? parsed.data : fallback;
  };
  const redirects = Array.isArray(raw.redirects) ? raw.redirects.flatMap((item) => {
    const parsed = helpRedirectSchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  }) : [];
  const unique = redirects.filter((item, index) => redirects.findIndex((other) => other.from.toLowerCase() === item.from.toLowerCase()) === index).slice(0, MAX_REDIRECTS);
  return {
    languageStyle: field(z.enum(HELP_LANGUAGE_STYLES), raw.languageStyle, DEFAULT_ROUTING.languageStyle),
    pageStyle: field(z.enum(HELP_PAGE_STYLES), raw.pageStyle, DEFAULT_ROUTING.pageStyle),
    searchPath: field(searchPathSchema, raw.searchPath, DEFAULT_SEARCH_PATH),
    basePath: field(basePathSchema, raw.basePath, ''),
    redirects: unique,
  };
}

export interface RoutePage {
  slug: string;
  section: string | null;
  path: string | null;
  paths: Partial<Record<Language, string>>;
}

export interface RouteDomain {
  host: string;
  language: Language | null;
  primary: boolean;
  verified: boolean;
}

export interface RouteCenter {
  slug: string;
  language: Language;
  languages: Language[];
  routing: HelpRouting;
  domains: RouteDomain[];
  pages: RoutePage[];
  sections: string[];
}

export interface RouteHost {
  host: string | null;
  language: Language | null;
}

export type HelpTarget = { kind: 'home' } | { kind: 'search'; query?: string } | { kind: 'section'; section: string } | { kind: 'page'; page: string; anchor?: string };

export interface HelpLocation {
  host: string | null;
  path: string;
}

export type HelpRedirectTo = { language: Language; target: HelpTarget } | { path: string } | { url: string };

export type HelpResolution =
  | { kind: 'home'; language: Language }
  | { kind: 'search'; language: Language }
  | { kind: 'section'; language: Language; section: string }
  | { kind: 'page'; language: Language; page: string }
  | { kind: 'redirect'; permanent: boolean; to: HelpRedirectTo }
  | { kind: 'notFound' };

function offers(center: RouteCenter, language: Language): boolean {
  return center.languages.includes(language);
}

function domainOf(center: RouteCenter, host: string | null): RouteDomain | null {
  return host ? (center.domains.find((domain) => domain.host === host) ?? null) : null;
}

export function bareLanguage(center: RouteCenter, host: RouteHost | string | null): Language | null {
  if (center.routing.languageStyle === 'prefix-all') return null;
  const name = typeof host === 'string' || host === null ? host : host.host;
  if (name && center.routing.languageStyle === 'domain') {
    const given = typeof host === 'object' && host ? host.language : null;
    const bound = given ?? domainOf(center, name)?.language ?? null;
    if (bound && offers(center, bound)) return bound;
  }
  return center.language;
}

function pick(domains: RouteDomain[]): RouteDomain | null {
  return domains.find((domain) => domain.primary) ?? domains[0] ?? null;
}

export function boundHost(center: RouteCenter, language: Language): string | null {
  if (center.routing.languageStyle !== 'domain') return null;
  return pick(center.domains.filter((domain) => domain.verified && domain.language === language))?.host ?? null;
}

export function canonicalHost(center: RouteCenter, language: Language): string | null {
  const verified = center.domains.filter((domain) => domain.verified);
  if (center.routing.languageStyle === 'domain') {
    const own = boundHost(center, language);
    if (own) return own;
    return pick(verified.filter((domain) => !domain.language || !offers(center, domain.language)))?.host ?? pick(verified)?.host ?? null;
  }
  return pick(verified)?.host ?? null;
}

export function pagePathOf(center: RouteCenter, slug: string, language: Language): string {
  const page = center.pages.find((item) => item.slug === slug);
  if (!page) return slug;
  return page.paths[language] ?? page.path ?? (center.routing.pageStyle === 'section' && page.section ? `${page.section}/${page.slug}` : page.slug);
}

function targetTail(center: RouteCenter, target: HelpTarget, language: Language): { segment: string; suffix: string } {
  switch (target.kind) {
    case 'home':
      return { segment: '', suffix: '' };
    case 'search':
      return { segment: `/${center.routing.searchPath}`, suffix: target.query ? `?q=${encodeURIComponent(target.query)}` : '' };
    case 'section':
      return center.routing.pageStyle === 'section' ? { segment: `/${target.section}`, suffix: '' } : { segment: '', suffix: `#section-${target.section}` };
    case 'page':
      return { segment: `/${pagePathOf(center, target.page, language)}`, suffix: target.anchor ? `#${target.anchor}` : '' };
  }
}

export function locateHelp(center: RouteCenter, target: HelpTarget, language: Language, from: RouteHost | null = null): HelpLocation {
  let host: string | null;
  if (from) host = from.host === null ? null : (boundHost(center, language) ?? from.host);
  else host = canonicalHost(center, language);
  const base = host === null ? `/help/${center.slug}` : center.routing.basePath;
  const bare = host !== null && from && host === from.host ? bareLanguage(center, from) : bareLanguage(center, host);
  const prefix = language === bare ? '' : `/${language}`;
  const tail = targetTail(center, target, language);
  const pathname = `${base}${prefix}${tail.segment}` || '/';
  return { host, path: `${pathname}${tail.suffix}` };
}

export function helpHref(center: RouteCenter, target: HelpTarget, language: Language, from: RouteHost): string {
  const location = locateHelp(center, target, language, from);
  return location.host === from.host ? location.path : `https://${location.host}${location.path}`;
}

export function absoluteHelpUrl(location: HelpLocation, consoleUrl: (path: string) => string | null): string | null {
  return location.host ? `https://${location.host}${location.path}` : consoleUrl(location.path);
}

function lower(value: string): string {
  return value.toLowerCase();
}

function resolveIn(center: RouteCenter, rest: string[], language: Language): HelpResolution {
  if (!rest.length) return { kind: 'home', language };
  if (rest.length === 1 && rest[0] === center.routing.searchPath) return { kind: 'search', language };
  const joined = rest.join('/');
  const exact = center.pages.find((page) => pagePathOf(center, page.slug, language) === joined);
  if (exact) return { kind: 'page', language, page: exact.slug };
  if (center.routing.pageStyle === 'section' && rest.length === 1 && center.sections.includes(rest[0])) return { kind: 'section', language, section: rest[0] };
  const other = center.pages.find((page) => page.slug === joined || page.path === joined || (page.section && `${page.section}/${page.slug}` === joined) || Object.values(page.paths).includes(joined));
  if (other) return { kind: 'redirect', permanent: true, to: { language, target: { kind: 'page', page: other.slug } } };
  if (center.routing.pageStyle === 'flat' && rest.length === 1 && center.sections.includes(rest[0])) return { kind: 'redirect', permanent: false, to: { language, target: { kind: 'section', section: rest[0] } } };
  return { kind: 'notFound' };
}

function targetOf(resolution: HelpResolution): HelpTarget | null {
  switch (resolution.kind) {
    case 'home':
      return { kind: 'home' };
    case 'search':
      return { kind: 'search' };
    case 'section':
      return { kind: 'section', section: resolution.section };
    case 'page':
      return { kind: 'page', page: resolution.page };
    default:
      return null;
  }
}

export function resolveHelpPath(segments: readonly string[], center: RouteCenter, host: RouteHost): HelpResolution {
  if (segments.length > MAX_REQUEST_SEGMENTS) return { kind: 'notFound' };
  if (segments.length) {
    const requested = lower(`/${segments.join('/')}`);
    const redirect = center.routing.redirects.find((item) => lower(item.from) === requested);
    if (redirect) return { kind: 'redirect', permanent: redirect.permanent, to: redirect.to.startsWith('https://') ? { url: redirect.to } : { path: redirect.to } };
  }
  if (!segments.every((segment) => REQUEST_SEGMENT.test(segment))) return { kind: 'notFound' };
  const bare = bareLanguage(center, host);
  const [first, ...after] = segments;
  let language: Language;
  let rest: string[];
  if (first !== undefined && isLanguage(first)) {
    if (!offers(center, first)) return { kind: 'notFound' };
    if (first === bare) return { kind: 'redirect', permanent: true, to: { path: `/${after.join('/')}` } };
    language = first;
    rest = after;
  } else {
    if (bare === null) {
      if (!segments.length) return { kind: 'redirect', permanent: false, to: { language: center.language, target: { kind: 'home' } } };
      const found = resolveIn(center, [...segments], center.language);
      const target = found.kind === 'redirect' && 'target' in found.to ? found.to.target : targetOf(found);
      return target ? { kind: 'redirect', permanent: true, to: { language: center.language, target } } : { kind: 'notFound' };
    }
    language = bare;
    rest = [...segments];
  }
  const found = resolveIn(center, rest, language);
  const target = targetOf(found);
  if (target && host.host !== null && center.routing.languageStyle === 'domain') {
    const own = boundHost(center, language);
    if (own && own !== host.host) return { kind: 'redirect', permanent: false, to: { language, target } };
  }
  return found;
}

export interface RouteProblem {
  language: Language;
  path: string;
  kind: 'duplicate' | 'reserved' | 'section';
  pages: string[];
}

export function routeProblems(center: RouteCenter): RouteProblem[] {
  const problems: RouteProblem[] = [];
  for (const language of center.languages) {
    const byPath = new Map<string, string[]>();
    for (const page of center.pages) {
      const path = pagePathOf(center, page.slug, language);
      byPath.set(path, [...(byPath.get(path) ?? []), page.slug]);
    }
    for (const [path, pages] of byPath) {
      const first = pathSegments(path)[0] ?? '';
      if (pages.length > 1) problems.push({ language, path, kind: 'duplicate', pages });
      if (first === center.routing.searchPath && pathSegments(path).length === 1) problems.push({ language, path, kind: 'reserved', pages });
      else if ((LANGUAGES as readonly string[]).includes(first)) problems.push({ language, path, kind: 'reserved', pages });
      if (center.routing.pageStyle === 'section' && center.sections.includes(path)) problems.push({ language, path, kind: 'section', pages });
    }
  }
  return problems;
}

export function sameProblems(a: readonly RouteProblem[], b: RouteProblem): boolean {
  return a.some((item) => item.language === b.language && item.path === b.path && item.kind === b.kind && item.pages.join(',') === b.pages.join(','));
}
