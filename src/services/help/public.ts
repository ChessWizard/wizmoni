import type { Design } from '@/core/help-design/model';
import { parseDesign } from '@/core/help-design/model';
import { fuse } from '@/core/knowledge/rank';
import type { HelpConfig, HelpIcon, HelpKind, HelpLanguage, PublishedPage } from '@/core/help/model';
import type { HelpTarget, RouteCenter, RouteDomain, RoutePage } from '@/core/help/routing';
import { absoluteHelpUrl, locateHelp, pagePathOf, routingOf } from '@/core/help/routing';
import { HELP_ICONS, HELP_LANGUAGES, centerTextsSchema, extraLanguages, helpConfigSchema, helpLanguagesOf, publishedSchema, sectionTextsSchema } from '@/core/help/model';
import { helpErrorCodes, helpText, parseHelp } from '@/core/help/content';
import { scoreOf, searchTerms, snippetOf } from '@/core/help/search';
import { prisma } from '@/services/db/client';
import { publicUrl } from '@/services/paths';

export interface PublicHelpPage {
  slug: string;
  title: string;
  summary: string | null;
  kind: HelpKind;
  tags: string[];
  sectionId: string | null;
  section: string | null;
  path: string;
  publishedAt: number;
  language: HelpLanguage;
  languages: HelpLanguage[];
}

export interface PublicHelpSection {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  icon: HelpIcon | null;
  pages: PublicHelpPage[];
}

export interface PublicHelp {
  id: string;
  projectId: string;
  slug: string;
  title: string;
  description: string | null;
  purpose: string | null;
  language: HelpLanguage;
  defaultLanguage: HelpLanguage;
  languages: HelpLanguage[];
  prefix: HelpLanguage | null;
  noindex: boolean;
  domains: RouteDomain[];
  accent: string | null;
  config: HelpConfig;
  sections: PublicHelpSection[];
  loose: PublicHelpPage[];
  updatedAt: number | null;
  url: string | null;
  route: RouteCenter;
  design: Design;
}

interface Indexed {
  page: PublicHelpPage;
  body: string;
  text: string;
  codes: string[];
}

interface Loaded {
  help: PublicHelp;
  index: Map<string, Indexed>;
}

export interface HelpHit {
  page: PublicHelpPage;
  section: string | null;
  snippet: string;
  score: number;
}

export interface HelpSearchResult {
  help: PublicHelp;
  terms: string[];
  hits: HelpHit[];
}

const TTL_MS = 30_000;
const KEY = Symbol.for('wizmoni.helpCenters');

function cache(): Map<string, { at: number; value: Loaded | null }> {
  const holder = globalThis as unknown as Record<symbol, Map<string, { at: number; value: Loaded | null }> | undefined>;
  holder[KEY] ??= new Map();
  return holder[KEY];
}

function cacheKey(slug: string, language: HelpLanguage | null): string {
  return `${slug}|${language ?? ''}`;
}

export function forgetHelp(slug?: string): void {
  if (!slug) {
    cache().clear();
    return;
  }
  for (const key of [...cache().keys()]) if (key.startsWith(`${slug}|`)) cache().delete(key);
}

export function languageCode(value: string | null | undefined): HelpLanguage | null {
  return value && (HELP_LANGUAGES as readonly string[]).includes(value) ? (value as HelpLanguage) : null;
}

export interface RouteSource {
  slug: string;
  language: string;
  languages: readonly string[];
  routing: unknown;
  domains: readonly { host: string; language: string | null; primary: boolean; verifiedAt: Date | null }[];
  sections: readonly { id: string; slug: string }[];
  pages: readonly { slug: string; sectionId: string | null; path: string | null; translations?: readonly { language: string; path: string | null }[] }[];
}

export function routeCenterOf(source: RouteSource): RouteCenter {
  const language = languageCode(source.language) ?? 'tr';
  const languages = helpLanguagesOf({ language, languages: extraLanguages(language, source.languages) });
  const sections = new Map(source.sections.map((section) => [section.id, section.slug]));
  return {
    slug: source.slug,
    language,
    languages,
    routing: routingOf(source.routing),
    domains: source.domains.map((domain) => ({ host: domain.host, language: languageCode(domain.language), primary: domain.primary, verified: domain.verifiedAt !== null })),
    sections: [...sections.values()],
    pages: source.pages.map((page) => ({
      slug: page.slug,
      section: page.sectionId ? (sections.get(page.sectionId) ?? null) : null,
      path: page.path,
      paths: Object.fromEntries((page.translations ?? []).flatMap((translation) => {
        const code = languageCode(translation.language);
        return code && code !== language && translation.path ? [[code, translation.path]] : [];
      })) as RoutePage['paths'],
    })),
  };
}

export function helpUrl(route: RouteCenter, target: HelpTarget = { kind: 'home' }, language: HelpLanguage | null = null): string | null {
  return absoluteHelpUrl(locateHelp(route, target, language ?? route.language, null), (path) => publicUrl(path) ?? null);
}

async function load(slug: string, wanted: HelpLanguage | null): Promise<Loaded | null> {
  const row = await prisma.helpCenter.findUnique({
    where: { slug },
    include: {
      domains: { orderBy: [{ primary: 'desc' }, { createdAt: 'asc' }] },
      sections: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] },
      pages: {
        where: { OR: [{ publishedAt: { not: null } }, { translations: { some: { publishedAt: { not: null } } } }] },
        orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
        include: { translations: { where: { publishedAt: { not: null } }, select: { language: true, published: true, publishedAt: true, path: true } } },
      },
    },
  });
  if (!row?.enabled) return null;
  const defaultLanguage = languageCode(row.language) ?? 'tr';
  const offered = helpLanguagesOf({ language: defaultLanguage, languages: extraLanguages(defaultLanguage, row.languages) });
  const language = wanted ?? defaultLanguage;
  if (!offered.includes(language)) return null;
  const route = routeCenterOf({ ...row, pages: row.pages.map((page) => ({ ...page, translations: page.translations.filter((translation) => offered.includes(translation.language as HelpLanguage)) })) });
  const sectionSlugs = new Map(row.sections.map((section) => [section.id, section.slug]));
  const texts = centerTextsSchema.parse(row.texts ?? {})[language];
  const index = new Map<string, Indexed>();
  for (const page of row.pages) {
    const own = new Map<HelpLanguage, { snapshot: PublishedPage; at: number }>();
    const base = page.publishedAt ? publishedSchema.safeParse(page.published) : null;
    if (base?.success) own.set(defaultLanguage, { snapshot: base.data, at: page.publishedAt?.getTime() ?? 0 });
    for (const translation of page.translations) {
      const code = languageCode(translation.language);
      const parsed = publishedSchema.safeParse(translation.published);
      if (code && code !== defaultLanguage && offered.includes(code) && parsed.success) own.set(code, { snapshot: parsed.data, at: translation.publishedAt?.getTime() ?? 0 });
    }
    const contentLanguage = own.has(language) ? language : own.has(defaultLanguage) ? defaultLanguage : null;
    const chosen = contentLanguage ? own.get(contentLanguage) : null;
    if (!contentLanguage || !chosen) continue;
    const blocks = parseHelp(chosen.snapshot.body);
    index.set(page.slug, {
      page: {
        slug: page.slug,
        title: chosen.snapshot.title,
        summary: chosen.snapshot.summary,
        kind: chosen.snapshot.kind,
        tags: chosen.snapshot.tags,
        sectionId: page.sectionId,
        section: page.sectionId ? (sectionSlugs.get(page.sectionId) ?? null) : null,
        path: pagePathOf(route, page.slug, language),
        publishedAt: chosen.at,
        language: contentLanguage,
        languages: offered.filter((code) => own.has(code)),
      },
      body: chosen.snapshot.body,
      text: helpText(blocks),
      codes: helpErrorCodes(blocks),
    });
  }
  const pages = [...index.values()].map((item) => item.page);
  const sections = row.sections
    .map((section) => {
      const local = language === defaultLanguage ? null : sectionTextsSchema.parse(section.texts ?? {})[language];
      return {
        id: section.id,
        slug: section.slug,
        title: local?.title || section.title,
        description: local?.title || local?.description ? local.description || null : section.description,
        icon: section.icon && (HELP_ICONS as readonly string[]).includes(section.icon) ? (section.icon as HelpIcon) : null,
        pages: pages.filter((page) => page.sectionId === section.id),
      };
    })
    .filter((section) => section.pages.length);
  const known = new Set(sections.map((section) => section.id));
  const published = { ...route, sections: sections.map((section) => section.slug), pages: route.pages.filter((page) => index.has(page.slug)) };
  const updated = pages.reduce((latest, page) => Math.max(latest, page.publishedAt), 0);
  const config = helpConfigSchema.parse(row.config ?? {});
  const local = language === defaultLanguage ? null : texts;
  const prefix = language === defaultLanguage ? null : language;
  return {
    help: {
      id: row.id,
      projectId: row.projectId,
      slug: row.slug,
      title: local?.title || row.title,
      description: local?.title || local?.description ? local.description || null : row.description,
      purpose: row.purpose,
      language,
      defaultLanguage,
      languages: offered,
      prefix,
      noindex: row.noindex,
      domains: route.domains,
      accent: row.accent,
      config: {
        links: config.links.map((link, at) => ({ ...link, label: local?.links[at] || link.label })),
        contact: config.contact ? { ...config.contact, label: local?.contact || config.contact.label } : null,
      },
      sections,
      loose: pages.filter((page) => !page.sectionId || !known.has(page.sectionId)),
      updatedAt: updated || null,
      url: helpUrl(published, { kind: 'home' }, language),
      route: published,
      design: parseDesign(row.design, row.accent),
    },
    index,
  };
}

async function loaded(slug: string, language: HelpLanguage | null = null, now = Date.now()): Promise<Loaded | null> {
  const store = cache();
  const key = cacheKey(slug, language);
  if (language) {
    const base = store.get(cacheKey(slug, null));
    if (base && now - base.at < TTL_MS && base.value?.help.defaultLanguage === language) return base.value;
  }
  const hit = store.get(key);
  if (hit && now - hit.at < TTL_MS) return hit.value;
  const value = await load(slug, language);
  store.set(key, { at: now, value });
  return value;
}

export async function publicHelp(slug: string, language: HelpLanguage | null = null): Promise<PublicHelp | null> {
  return (await loaded(slug, language))?.help ?? null;
}

export function navOrder(help: Pick<PublicHelp, 'sections' | 'loose'>): PublicHelpPage[] {
  return [...help.sections.flatMap((section) => section.pages), ...help.loose];
}

export async function publicHelpPage(slug: string, pageSlug: string, language: HelpLanguage | null = null): Promise<{ help: PublicHelp; page: PublicHelpPage; body: string; section: PublicHelpSection | null; previous: PublicHelpPage | null; next: PublicHelpPage | null } | null> {
  const data = await loaded(slug, language);
  const item = data?.index.get(pageSlug);
  if (!data || !item) return null;
  const order = navOrder(data.help);
  const at = order.findIndex((page) => page.slug === pageSlug);
  return {
    help: data.help,
    page: item.page,
    body: item.body,
    section: data.help.sections.find((section) => section.id === item.page.sectionId) ?? null,
    previous: at > 0 ? order[at - 1] : null,
    next: at >= 0 && at < order.length - 1 ? order[at + 1] : null,
  };
}

export async function routeOfHelp(slug: string): Promise<RouteCenter | null> {
  return (await loaded(slug, null))?.help.route ?? null;
}

export async function searchHelp(slug: string, query: string, limit = 20, language: HelpLanguage | null = null): Promise<HelpSearchResult | null> {
  const data = await loaded(slug, language);
  if (!data) return null;
  const terms = searchTerms(query);
  const sections = new Map(data.help.sections.map((section) => [section.id, section.title]));
  const words = [...data.index.values()]
    .map((item) => ({ item, score: scoreOf({ title: item.page.title, summary: item.page.summary, tags: item.page.tags, codes: item.codes, text: item.text }, terms) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.item.page.title.localeCompare(b.item.page.title));
  const meaning = new Map<string, { item: Indexed; excerpt: string }>();
  const { semanticHelpHits } = await import('./semantic');
  for (const hit of await semanticHelpHits(data.help.id, query, data.help.language, limit)) {
    const pageSlug = hit.docKey.slice(hit.docKey.indexOf(':') + 1);
    const item = data.index.get(pageSlug);
    if (item && !meaning.has(pageSlug)) meaning.set(pageSlug, { item, excerpt: hit.excerpt });
  }
  const sectionOf = (item: Indexed) => (item.page.sectionId ? (sections.get(item.page.sectionId) ?? null) : null);
  if (!meaning.size) return { help: data.help, terms, hits: words.slice(0, limit).map(({ item, score }) => ({ page: item.page, section: sectionOf(item), snippet: snippetOf(item.text, terms), score })) };
  const lexical = new Set(words.map((entry) => entry.item.page.slug));
  const hits = fuse<Indexed>([words.map((entry) => entry.item), [...meaning.values()].map((entry) => entry.item)], (item) => item.page.slug, [1, 1])
    .slice(0, limit)
    .map(({ item, score }) => ({ page: item.page, section: sectionOf(item), snippet: lexical.has(item.page.slug) ? snippetOf(item.text, terms) : (meaning.get(item.page.slug)?.excerpt ?? snippetOf(item.text, terms)), score: Math.round(score * 100000) / 100 }));
  return { help: data.help, terms, hits };
}

async function centersOf(projectId: string, language: string | null | undefined): Promise<{ slug: string; language: HelpLanguage | null }[]> {
  const rows = await prisma.helpCenter.findMany({ where: { projectId, enabled: true }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], select: { slug: true, language: true, languages: true } });
  const wanted = language ? languageCode(language.trim().toLowerCase()) : null;
  return rows.map((row) => ({ slug: row.slug, language: wanted && wanted !== row.language && row.languages.includes(wanted) ? wanted : null }));
}

export async function helpSearchFor(projectId: string, query: string, language?: string | null): Promise<object> {
  const centers = await centersOf(projectId, language);
  const found = (await Promise.all(centers.map((center) => searchHelp(center.slug, query, 6, center.language)))).filter((item): item is HelpSearchResult => item !== null);
  if (!found.length) return { exists: false, note: 'This project has no published help center.' };
  if (!found[0].terms.length && !found.some((result) => result.hits.length)) return { error: 'Search with at least one word of two or more letters.' };
  const hits = found
    .flatMap((result) => result.hits.map((hit) => ({ hit, help: result.help })))
    .sort((a, b) => b.hit.score - a.hit.score)
    .slice(0, 6);
  return {
    helpCenter: found[0].help.title,
    language: found[0].help.language,
    languages: found[0].help.languages,
    ...(found.length > 1 ? { helpCenters: found.map((result) => ({ center: result.help.slug, title: result.help.title, purpose: result.help.purpose })) } : {}),
    results: hits.map(({ hit, help }) => ({ center: help.slug, page: hit.page.slug, title: hit.page.title, section: hit.section, kind: hit.page.kind, language: hit.page.language, summary: hit.page.summary, excerpt: hit.snippet, url: helpUrl(help.route, { kind: 'page', page: hit.page.slug }, help.language) })),
    ...(hits.length ? {} : { note: 'No page matched. Try other words, a shorter query or an error code.' }),
  };
}

export async function helpReadFor(projectId: string, pageSlug: string, language?: string | null): Promise<object> {
  const centers = await centersOf(projectId, language);
  if (!centers.length) return { exists: false, note: 'This project has no published help center.' };
  const wanted = pageSlug.trim().toLowerCase();
  const split = wanted.indexOf('/');
  const centerSlug = split > 0 ? wanted.slice(0, split) : null;
  const page = split > 0 ? wanted.slice(split + 1) : wanted;
  for (const center of centers) {
    if (centerSlug && center.slug !== centerSlug) continue;
    const found = await publicHelpPage(center.slug, page, center.language);
    if (!found) continue;
    return {
      center: found.help.slug,
      helpCenter: found.help.title,
      title: found.page.title,
      section: found.section?.title ?? null,
      kind: found.page.kind,
      language: found.page.language,
      languages: found.page.languages,
      summary: found.page.summary,
      updatedAt: new Date(found.page.publishedAt).toISOString(),
      url: helpUrl(found.help.route, { kind: 'page', page: found.page.slug }, found.help.language),
      content: found.body,
    };
  }
  return { error: `No published page is called "${pageSlug}". Search first and use a page name from the results.` };
}

export async function enabledHelpProjects(projectIds: readonly string[]): Promise<Set<string>> {
  if (!projectIds.length) return new Set();
  const rows = await prisma.helpCenter.findMany({ where: { projectId: { in: [...projectIds] }, enabled: true }, select: { projectId: true } });
  return new Set(rows.map((row) => row.projectId));
}
