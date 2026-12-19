import type { HelpConfig, HelpIcon, HelpKind, HelpLanguage, PublishedPage } from '@/core/help/model';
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
  language: HelpLanguage;
  defaultLanguage: HelpLanguage;
  languages: HelpLanguage[];
  prefix: HelpLanguage | null;
  noindex: boolean;
  domain: string | null;
  accent: string | null;
  config: HelpConfig;
  sections: PublicHelpSection[];
  loose: PublicHelpPage[];
  updatedAt: number | null;
  url: string | null;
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

export function helpUrl(center: { slug: string; domain: string | null }, page?: string, language?: HelpLanguage | null): string | null {
  const parts = [...(language ? [language] : []), ...(page ? [page] : [])];
  if (center.domain) return `https://${center.domain}/${parts.join('/')}`;
  return publicUrl(`/help/${center.slug}${parts.map((part) => `/${part}`).join('')}`) ?? null;
}

function languageCode(value: string): HelpLanguage | null {
  return (HELP_LANGUAGES as readonly string[]).includes(value) ? (value as HelpLanguage) : null;
}

async function load(slug: string, wanted: HelpLanguage | null): Promise<Loaded | null> {
  const row = await prisma.helpCenter.findUnique({
    where: { slug },
    include: {
      sections: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] },
      pages: {
        where: { OR: [{ publishedAt: { not: null } }, { translations: { some: { publishedAt: { not: null } } } }] },
        orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
        include: { translations: { where: { publishedAt: { not: null } }, select: { language: true, published: true, publishedAt: true } } },
      },
    },
  });
  if (!row?.enabled) return null;
  const defaultLanguage = languageCode(row.language) ?? 'tr';
  const offered = helpLanguagesOf({ language: defaultLanguage, languages: extraLanguages(defaultLanguage, row.languages) });
  const language = wanted ?? defaultLanguage;
  if (!offered.includes(language) || wanted === defaultLanguage) return null;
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
      language,
      defaultLanguage,
      languages: offered,
      prefix,
      noindex: row.noindex,
      domain: row.domain,
      accent: row.accent,
      config: {
        links: config.links.map((link, at) => ({ ...link, label: local?.links[at] || link.label })),
        contact: config.contact ? { ...config.contact, label: local?.contact || config.contact.label } : null,
      },
      sections,
      loose: pages.filter((page) => !page.sectionId || !known.has(page.sectionId)),
      updatedAt: updated || null,
      url: helpUrl(row, undefined, prefix),
    },
    index,
  };
}

async function loaded(slug: string, language: HelpLanguage | null = null, now = Date.now()): Promise<Loaded | null> {
  const store = cache();
  const key = cacheKey(slug, language);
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

export async function searchHelp(slug: string, query: string, limit = 20, language: HelpLanguage | null = null): Promise<{ help: PublicHelp; terms: string[]; hits: HelpHit[] } | null> {
  const data = await loaded(slug, language);
  if (!data) return null;
  const terms = searchTerms(query);
  const sections = new Map(data.help.sections.map((section) => [section.id, section.title]));
  const hits = [...data.index.values()]
    .map((item) => ({ item, score: scoreOf({ title: item.page.title, summary: item.page.summary, tags: item.page.tags, codes: item.codes, text: item.text }, terms) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.item.page.title.localeCompare(b.item.page.title))
    .slice(0, limit)
    .map(({ item, score }) => ({ page: item.page, section: item.page.sectionId ? (sections.get(item.page.sectionId) ?? null) : null, snippet: snippetOf(item.text, terms), score }));
  return { help: data.help, terms, hits };
}

async function centerOf(projectId: string, language: string | null | undefined): Promise<{ slug: string; language: HelpLanguage | null } | null> {
  const row = await prisma.helpCenter.findUnique({ where: { projectId }, select: { slug: true, enabled: true, language: true, languages: true } });
  if (!row?.enabled) return null;
  const wanted = language ? languageCode(language.trim().toLowerCase()) : null;
  return { slug: row.slug, language: wanted && wanted !== row.language && row.languages.includes(wanted) ? wanted : null };
}

export async function helpSearchFor(projectId: string, query: string, language?: string | null): Promise<object> {
  const center = await centerOf(projectId, language);
  const found = center ? await searchHelp(center.slug, query, 6, center.language) : null;
  if (!found) return { exists: false, note: 'This project has no published help center.' };
  if (!found.terms.length) return { error: 'Search with at least one word of two or more letters.' };
  return {
    helpCenter: found.help.title,
    language: found.help.language,
    languages: found.help.languages,
    results: found.hits.map((hit) => ({ page: hit.page.slug, title: hit.page.title, section: hit.section, kind: hit.page.kind, language: hit.page.language, summary: hit.page.summary, excerpt: hit.snippet, url: helpUrl(found.help, hit.page.slug, found.help.prefix) })),
    ...(found.hits.length ? {} : { note: 'No page matched. Try other words, a shorter query or an error code.' }),
  };
}

export async function helpReadFor(projectId: string, pageSlug: string, language?: string | null): Promise<object> {
  const center = await centerOf(projectId, language);
  const found = center ? await publicHelpPage(center.slug, pageSlug.trim().toLowerCase(), center.language) : null;
  if (!center) return { exists: false, note: 'This project has no published help center.' };
  if (!found) return { error: `No published page is called "${pageSlug}". Search first and use a page name from the results.` };
  return {
    title: found.page.title,
    section: found.section?.title ?? null,
    kind: found.page.kind,
    language: found.page.language,
    languages: found.page.languages,
    summary: found.page.summary,
    updatedAt: new Date(found.page.publishedAt).toISOString(),
    url: helpUrl(found.help, found.page.slug, found.help.prefix),
    content: found.body,
  };
}

export async function enabledHelpProjects(projectIds: readonly string[]): Promise<Set<string>> {
  if (!projectIds.length) return new Set();
  const rows = await prisma.helpCenter.findMany({ where: { projectId: { in: [...projectIds] }, enabled: true }, select: { projectId: true } });
  return new Set(rows.map((row) => row.projectId));
}
