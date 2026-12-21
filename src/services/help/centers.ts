import { Prisma } from '@prisma/client';
import type { HelpCenter, HelpDomain, HelpPage, HelpPageTranslation, HelpSection } from '@prisma/client';
import type { HelpGlossary } from '@/core/help/glossary';
import { glossaryOf } from '@/core/help/glossary';
import type { CenterText, HelpCenterInput, HelpConfig, HelpDomainInput, HelpIcon, HelpKind, HelpLanguage, HelpPageInput, HelpSectionInput, HelpTranslationInput, LanguageTexts, SectionText } from '@/core/help/model';
import { HELP_ICONS, HELP_KINDS, HELP_LANGUAGES, MAX_CENTERS, MAX_DOMAINS, MAX_PAGES, MAX_SECTIONS, centerTextsSchema, extraLanguages, helpConfigSchema, publishedSchema, sectionTextsSchema } from '@/core/help/model';
import type { HelpRouting, RouteCenter, RouteProblem } from '@/core/help/routing';
import { routeProblems, routingOf, sameProblems } from '@/core/help/routing';
import type { HelpTextStatus } from '@/core/help/status';
import { pageSourceHash, textSourceHash, textStatus, translationStatus } from '@/core/help/status';
import { sameHost } from '@/core/status/design';
import { prisma } from '@/services/db/client';
import { forgetHelp, helpUrl, routeCenterOf } from './public';
import { forgetHelpDomains, helpHostTaken } from './domains';

export class HelpError extends Error {}

export interface HelpSectionView {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  icon: HelpIcon | null;
  position: number;
  texts: LanguageTexts<SectionText>;
  statuses: Partial<Record<HelpLanguage, HelpTextStatus>>;
}

export interface HelpTranslationState {
  language: HelpLanguage;
  live: boolean;
  changed: boolean;
  empty: boolean;
  status: HelpTextStatus;
  path: string | null;
  publishedAt: number | null;
  updatedAt: number;
}

export interface HelpTranslationDetail extends HelpTranslationState {
  title: string;
  summary: string | null;
  tags: string[];
  body: string;
}

export interface HelpPageRow {
  id: string;
  slug: string;
  title: string;
  kind: HelpKind;
  sectionId: string | null;
  path: string | null;
  position: number;
  live: boolean;
  changed: boolean;
  empty: boolean;
  publishedAt: number | null;
  updatedAt: number;
  translations: HelpTranslationState[];
}

export interface HelpDomainView {
  id: string;
  host: string;
  language: HelpLanguage | null;
  primary: boolean;
  verifiedAt: number | null;
}

export interface HelpCenterView {
  id: string;
  projectId: string;
  slug: string;
  title: string;
  description: string | null;
  purpose: string | null;
  position: number;
  language: HelpLanguage;
  languages: HelpLanguage[];
  texts: LanguageTexts<CenterText>;
  textStatuses: Partial<Record<HelpLanguage, HelpTextStatus>>;
  enabled: boolean;
  noindex: boolean;
  accent: string | null;
  config: HelpConfig;
  routing: HelpRouting;
  glossary: HelpGlossary;
  domains: HelpDomainView[];
  sections: HelpSectionView[];
  pages: HelpPageRow[];
  route: RouteCenter;
}

export interface HelpCenterSummary {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  purpose: string | null;
  position: number;
  language: HelpLanguage;
  languages: HelpLanguage[];
  enabled: boolean;
  domains: HelpDomainView[];
  sections: number;
  pages: number;
  live: number;
  url: string | null;
}

export interface HelpPageDetail {
  id: string;
  slug: string;
  title: string;
  summary: string | null;
  kind: HelpKind;
  sectionId: string | null;
  path: string | null;
  tags: string[];
  body: string;
  live: boolean;
  changed: boolean;
  publishedAt: number | null;
  updatedAt: number;
  translations: HelpTranslationDetail[];
}

type PageWithTranslations = HelpPage & { translations?: HelpPageTranslation[] };
type CenterRow = HelpCenter & { sections: HelpSection[]; pages: PageWithTranslations[]; domains: HelpDomain[] };

function pick<T extends string>(values: readonly T[], value: string | null, fallback: T): T {
  return value && (values as readonly string[]).includes(value) ? (value as T) : fallback;
}

export function languageOf(value: string | null | undefined): HelpLanguage {
  return pick<HelpLanguage>(HELP_LANGUAGES, value ?? null, 'tr');
}

function labelsOf(config: HelpConfig): string[] {
  return [...config.links.map((link) => link.label), config.contact?.label ?? ''];
}

export function sectionView(row: HelpSection, languages: readonly HelpLanguage[] = []): HelpSectionView {
  const texts = sectionTextsSchema.parse(row.texts ?? {});
  const hash = textSourceHash({ title: row.title, description: row.description });
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description,
    icon: row.icon ? pick<HelpIcon>(HELP_ICONS, row.icon, 'book') : null,
    position: row.position,
    texts,
    statuses: Object.fromEntries(languages.map((code) => [code, textStatus(texts[code], hash)])),
  };
}

export function pageChanged(row: Pick<HelpPage, 'title' | 'summary' | 'kind' | 'body' | 'tags' | 'published'>): boolean {
  const live = publishedSchema.safeParse(row.published);
  if (!live.success) return false;
  const snapshot = live.data;
  return snapshot.title !== row.title || (snapshot.summary ?? null) !== (row.summary ?? null) || snapshot.kind !== row.kind || snapshot.body !== row.body || snapshot.tags.join('\n') !== row.tags.join('\n');
}

function translationChanged(row: HelpPageTranslation, kind: string): boolean {
  return pageChanged({ title: row.title, summary: row.summary, kind, body: row.body, tags: row.tags, published: row.published });
}

function translationState(row: HelpPageTranslation, page: HelpPage): HelpTranslationState {
  const live = row.published !== null;
  const empty = !row.body.trim();
  return {
    language: languageOf(row.language),
    live,
    changed: live && translationChanged(row, page.kind),
    empty,
    status: translationStatus({ exists: true, empty, live, sourceHash: row.sourceHash, currentHash: pageSourceHash(page) }),
    path: row.path,
    publishedAt: row.publishedAt?.getTime() ?? null,
    updatedAt: row.updatedAt.getTime(),
  };
}

function snapshotOf(row: { title: string; summary: string | null; body: string; tags: string[] }, kind: string): Prisma.InputJsonObject {
  return { title: row.title, summary: row.summary, kind, body: row.body, tags: row.tags } as Prisma.InputJsonObject;
}

function pageRow(row: PageWithTranslations): HelpPageRow {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    kind: pick<HelpKind>(HELP_KINDS, row.kind, 'guide'),
    sectionId: row.sectionId,
    path: row.path,
    position: row.position,
    live: row.published !== null,
    changed: row.published !== null && pageChanged(row),
    empty: !row.body.trim(),
    publishedAt: row.publishedAt?.getTime() ?? null,
    updatedAt: row.updatedAt.getTime(),
    translations: (row.translations ?? []).map((translation) => translationState(translation, row)),
  };
}

export function pageDetailOf(row: PageWithTranslations): HelpPageDetail {
  return {
    ...pageRow(row),
    summary: row.summary,
    tags: [...row.tags],
    body: row.body,
    translations: (row.translations ?? []).map((translation) => ({ ...translationState(translation, row), title: translation.title, summary: translation.summary, tags: [...translation.tags], body: translation.body })),
  };
}

function domainView(row: HelpDomain): HelpDomainView {
  return { id: row.id, host: row.host, language: row.language && (HELP_LANGUAGES as readonly string[]).includes(row.language) ? (row.language as HelpLanguage) : null, primary: row.primary, verifiedAt: row.verifiedAt?.getTime() ?? null };
}

const DOMAIN_ORDER = [{ primary: 'desc' as const }, { createdAt: 'asc' as const }];
const CENTER_INCLUDE = {
  domains: { orderBy: DOMAIN_ORDER },
  sections: { orderBy: [{ position: 'asc' as const }, { createdAt: 'asc' as const }] },
  pages: { orderBy: [{ position: 'asc' as const }, { createdAt: 'asc' as const }], include: { translations: true } },
};

function centerView(row: CenterRow): HelpCenterView {
  const language = languageOf(row.language);
  const languages = extraLanguages(language, row.languages);
  const texts = centerTextsSchema.parse(row.texts ?? {});
  const config = helpConfigSchema.parse(row.config ?? {});
  const hash = textSourceHash({ title: row.title, description: row.description }, labelsOf(config));
  return {
    id: row.id,
    projectId: row.projectId,
    slug: row.slug,
    title: row.title,
    description: row.description,
    purpose: row.purpose,
    position: row.position,
    language,
    languages,
    texts: Object.fromEntries(languages.filter((code) => texts[code]).map((code) => [code, texts[code]])) as LanguageTexts<CenterText>,
    textStatuses: Object.fromEntries(languages.map((code) => [code, textStatus(texts[code], hash)])),
    enabled: row.enabled,
    noindex: row.noindex,
    accent: row.accent,
    config,
    routing: routingOf(row.routing),
    glossary: glossaryOf(row.glossary),
    domains: row.domains.map(domainView),
    sections: row.sections.map((section) => sectionView(section, languages)),
    pages: row.pages.map(pageRow),
    route: routeCenterOf(row),
  };
}

export async function helpCenterOf(centerId: string): Promise<HelpCenterView | null> {
  const row = await prisma.helpCenter.findUnique({ where: { id: centerId }, include: CENTER_INCLUDE });
  return row ? centerView(row) : null;
}

export async function helpCentersOf(projectId: string): Promise<HelpCenterSummary[]> {
  const rows = await prisma.helpCenter.findMany({
    where: { projectId },
    orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    include: { domains: { orderBy: DOMAIN_ORDER }, _count: { select: { sections: true, pages: true } }, pages: { where: { publishedAt: { not: null } }, select: { id: true } } },
  });
  return rows.map((row) => {
    const language = languageOf(row.language);
    const route = routeCenterOf({ ...row, sections: [], pages: [] });
    return {
      id: row.id,
      slug: row.slug,
      title: row.title,
      description: row.description,
      purpose: row.purpose,
      position: row.position,
      language,
      languages: extraLanguages(language, row.languages),
      enabled: row.enabled,
      domains: row.domains.map(domainView),
      sections: row._count.sections,
      pages: row._count.pages,
      live: row.pages.length,
      url: helpUrl(route),
    };
  });
}

export async function centerOfPage(pageId: string): Promise<string | null> {
  return (await prisma.helpPage.findUnique({ where: { id: pageId }, select: { centerId: true } }))?.centerId ?? null;
}

function uniqueTarget(error: unknown): string | null {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return JSON.stringify(error.meta?.target ?? '');
  return null;
}

function keptTexts<T extends { source?: string }>(texts: Partial<Record<HelpLanguage, T>>, languages: readonly HelpLanguage[], filled: (text: T) => boolean, previous: Partial<Record<HelpLanguage, T>>, hash: string, same: (a: T, b: T) => boolean): Prisma.InputJsonObject {
  return Object.fromEntries(
    languages
      .filter((code) => texts[code] && filled(texts[code] as T))
      .map((code) => {
        const text = texts[code] as T;
        const before = previous[code];
        const source = before && same(before, text) ? (before.source ?? '') : hash;
        return [code, { ...text, source }];
      }),
  ) as Prisma.InputJsonObject;
}

function sameCenterText(a: CenterText, b: CenterText): boolean {
  return a.title === b.title && a.description === b.description && a.contact === b.contact && a.links.join('\n') === b.links.join('\n');
}

function sameSectionText(a: SectionText, b: SectionText): boolean {
  return a.title === b.title && a.description === b.description;
}

function centerData(input: HelpCenterInput, previous: Partial<Record<HelpLanguage, CenterText>>) {
  const languages = extraLanguages(input.language, input.languages);
  const config: HelpConfig = { links: input.links, contact: input.contact };
  const hash = textSourceHash({ title: input.title, description: input.description }, labelsOf(config));
  return {
    slug: input.slug,
    title: input.title,
    description: input.description,
    purpose: input.purpose,
    language: input.language,
    languages,
    texts: keptTexts(input.texts, languages, (text) => Boolean(text.title || text.description || text.contact || text.links.some(Boolean)), previous, hash, sameCenterText),
    enabled: input.enabled,
    noindex: input.noindex,
    accent: input.accent,
    config: config as Prisma.InputJsonObject,
  };
}

async function switchDefault(tx: Prisma.TransactionClient, centerId: string, from: HelpLanguage, to: HelpLanguage, keep: boolean): Promise<void> {
  const rows = await tx.helpPageTranslation.findMany({ where: { language: to, page: { centerId } }, include: { page: true } });
  if (rows.length) await tx.helpPageTranslation.deleteMany({ where: { language: from, pageId: { in: rows.map((row) => row.pageId) } } });
  const paths = await tx.helpPage.findMany({ where: { centerId }, select: { id: true, path: true } });
  await tx.helpPage.updateMany({ where: { centerId }, data: { path: null } });
  for (const row of rows) {
    const page = row.page;
    await tx.helpPage.update({ where: { id: page.id }, data: { title: row.title, summary: row.summary, body: row.body, tags: row.tags, path: row.path, published: row.published ?? Prisma.DbNull, publishedAt: row.publishedAt } });
    await tx.helpPageTranslation.update({ where: { id: row.id }, data: { language: from, title: page.title, summary: page.summary, body: page.body, tags: page.tags, path: page.path, sourceHash: null, published: page.published ?? Prisma.DbNull, publishedAt: page.publishedAt } });
  }
  const swapped = new Set(rows.map((row) => row.pageId));
  for (const row of paths) if (!swapped.has(row.id) && row.path) await tx.helpPage.update({ where: { id: row.id }, data: { path: row.path } });
  if (keep) {
    const rest = await tx.helpPage.findMany({ where: { centerId, id: { notIn: [...swapped] } } });
    for (const page of rest) {
      const data = { title: page.title, summary: page.summary, body: page.body, tags: page.tags, path: null, sourceHash: null, published: page.published ?? Prisma.DbNull, publishedAt: page.publishedAt, updatedById: page.updatedById };
      await tx.helpPageTranslation.upsert({ where: { pageId_language: { pageId: page.id, language: from } }, create: { pageId: page.id, language: from, ...data }, update: data });
    }
  }
  await tx.helpPageTranslation.updateMany({ where: { page: { centerId } }, data: { sourceHash: null } });
  const sections = await tx.helpSection.findMany({ where: { centerId } });
  for (const section of sections) {
    const texts = sectionTextsSchema.parse(section.texts ?? {});
    const target = texts[to];
    const current = { title: section.title, description: section.description ?? '', source: '' };
    if (!target?.title) {
      if (keep && !texts[from]) await tx.helpSection.update({ where: { id: section.id }, data: { texts: { ...texts, [from]: current } as Prisma.InputJsonObject } });
      continue;
    }
    const next: LanguageTexts<SectionText> = { ...texts, [from]: current };
    delete next[to];
    await tx.helpSection.update({ where: { id: section.id }, data: { title: target.title, description: target.description || null, texts: next as Prisma.InputJsonObject } });
  }
}

async function centerRow(centerId: string): Promise<HelpCenter> {
  const row = await prisma.helpCenter.findUnique({ where: { id: centerId } });
  if (!row) throw new HelpError('help.error.missing');
  return row;
}

function clashKey(problem: RouteProblem): string {
  if (problem.kind === 'duplicate') return 'help.error.pathTaken';
  if (problem.kind === 'section') return 'help.error.pathSection';
  return 'help.error.pathReserved';
}

async function fullRoute(centerId: string, db: Prisma.TransactionClient | typeof prisma = prisma): Promise<RouteCenter> {
  const row = await db.helpCenter.findUnique({
    where: { id: centerId },
    include: { domains: true, sections: { select: { id: true, slug: true } }, pages: { select: { slug: true, sectionId: true, path: true, translations: { select: { language: true, path: true } } } } },
  });
  if (!row) throw new HelpError('help.error.missing');
  return routeCenterOf(row);
}

async function guardRoute(centerId: string, change: (route: RouteCenter) => RouteCenter): Promise<void> {
  const before = await fullRoute(centerId);
  const existing = routeProblems(before);
  const added = routeProblems(change(before)).filter((problem) => !sameProblems(existing, problem));
  if (added.length) throw new HelpError(clashKey(added[0]));
}

export async function createHelpCenter(projectId: string, input: HelpCenterInput): Promise<HelpCenter> {
  const count = await prisma.helpCenter.count({ where: { projectId } });
  if (count >= MAX_CENTERS) throw new HelpError('help.error.tooManyCenters');
  const last = await prisma.helpCenter.aggregate({ where: { projectId }, _max: { position: true } });
  try {
    const saved = await prisma.helpCenter.create({ data: { projectId, position: (last._max.position ?? -1) + 1, ...centerData(input, {}) } });
    forgetHelp(saved.slug);
    return saved;
  } catch (error) {
    if (uniqueTarget(error) !== null) throw new HelpError('help.error.slugTaken');
    throw error;
  }
}

export async function saveHelpCenter(centerId: string, input: HelpCenterInput): Promise<HelpCenter> {
  const previous = await centerRow(centerId);
  try {
    const switched = previous.language !== input.language ? { from: languageOf(previous.language), to: input.language } : null;
    const saved = await prisma.$transaction(async (tx) => {
      const row = await tx.helpCenter.update({ where: { id: centerId }, data: centerData(input, centerTextsSchema.parse(previous.texts ?? {})) });
      if (switched) await switchDefault(tx, row.id, switched.from, switched.to, extraLanguages(input.language, input.languages).includes(switched.from));
      const problems = routeProblems(await fullRoute(centerId, tx)).filter((problem) => problem.kind === 'duplicate');
      if (problems.length) throw new HelpError(clashKey(problems[0]));
      return row;
    });
    forgetHelp(saved.slug);
    forgetHelp(previous.slug);
    forgetHelpDomains();
    return saved;
  } catch (error) {
    if (uniqueTarget(error) !== null) throw new HelpError('help.error.slugTaken');
    throw error;
  }
}

export async function deleteHelpCenter(centerId: string): Promise<HelpCenter | null> {
  const row = await prisma.helpCenter.findUnique({ where: { id: centerId } });
  if (!row) return null;
  await prisma.helpCenter.delete({ where: { id: row.id } });
  forgetHelp(row.slug);
  forgetHelpDomains();
  return row;
}

export async function moveHelpCenter(centerId: string, direction: -1 | 1): Promise<boolean> {
  const center = await centerRow(centerId);
  const rows = await prisma.helpCenter.findMany({ where: { projectId: center.projectId }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], select: { id: true, position: true } });
  return swap(rows, centerId, direction, (rowId, position) => prisma.helpCenter.update({ where: { id: rowId }, data: { position } }));
}

export async function duplicateHelpCenter(centerId: string, input: { title: string; slug: string }, userId: string | null): Promise<HelpCenter> {
  const source = await prisma.helpCenter.findUnique({ where: { id: centerId }, include: { sections: true, pages: { include: { translations: true } } } });
  if (!source) throw new HelpError('help.error.missing');
  const count = await prisma.helpCenter.count({ where: { projectId: source.projectId } });
  if (count >= MAX_CENTERS) throw new HelpError('help.error.tooManyCenters');
  const last = await prisma.helpCenter.aggregate({ where: { projectId: source.projectId }, _max: { position: true } });
  try {
    return await prisma.$transaction(async (tx) => {
      const center = await tx.helpCenter.create({
        data: {
          projectId: source.projectId,
          slug: input.slug,
          title: input.title,
          description: source.description,
          purpose: source.purpose,
          position: (last._max.position ?? -1) + 1,
          language: source.language,
          languages: source.languages,
          enabled: false,
          noindex: source.noindex,
          accent: source.accent,
          config: source.config ?? {},
          texts: source.texts ?? {},
          routing: source.routing ?? {},
          glossary: source.glossary ?? {},
          design: source.design ?? {},
        },
      });
      const sections = new Map<string, string>();
      for (const section of source.sections) {
        const copy = await tx.helpSection.create({ data: { centerId: center.id, slug: section.slug, title: section.title, description: section.description, icon: section.icon, position: section.position, texts: section.texts ?? {} } });
        sections.set(section.id, copy.id);
      }
      for (const page of source.pages) {
        const copy = await tx.helpPage.create({ data: { centerId: center.id, sectionId: page.sectionId ? (sections.get(page.sectionId) ?? null) : null, slug: page.slug, title: page.title, summary: page.summary, kind: page.kind, body: page.body, tags: page.tags, path: page.path, position: page.position, updatedById: userId } });
        for (const translation of page.translations) await tx.helpPageTranslation.create({ data: { pageId: copy.id, language: translation.language, title: translation.title, summary: translation.summary, body: translation.body, tags: translation.tags, path: translation.path, sourceHash: translation.sourceHash, updatedById: userId } });
      }
      return center;
    });
  } catch (error) {
    if (uniqueTarget(error) !== null) throw new HelpError('help.error.slugTaken');
    throw error;
  }
}

export async function saveRouting(centerId: string, routing: HelpRouting): Promise<HelpCenter> {
  const center = await centerRow(centerId);
  await guardRoute(centerId, (route) => ({ ...route, routing }));
  const saved = await prisma.helpCenter.update({ where: { id: centerId }, data: { routing: routing as unknown as Prisma.InputJsonObject } });
  forgetHelp(center.slug);
  forgetHelpDomains();
  return saved;
}

export async function saveGlossary(centerId: string, glossary: HelpGlossary): Promise<HelpCenter> {
  return prisma.helpCenter.update({ where: { id: centerId }, data: { glossary: glossary as unknown as Prisma.InputJsonObject } });
}

async function domainUsable(host: string, except?: string): Promise<void> {
  if (sameHost(process.env.WIZMONI_URL, host)) throw new HelpError('help.error.domainConsole');
  if (await helpHostTaken(host, { domainId: except })) throw new HelpError('help.error.domainTaken');
}

function domainLanguage(center: HelpCenter, language: HelpLanguage | null): HelpLanguage | null {
  if (!language) return null;
  const base = languageOf(center.language);
  if (language !== base && !extraLanguages(base, center.languages).includes(language)) throw new HelpError('help.error.language');
  return language;
}

export async function addHelpDomain(centerId: string, input: HelpDomainInput, verified = false): Promise<HelpDomain> {
  const center = await centerRow(centerId);
  await domainUsable(input.host);
  const count = await prisma.helpDomain.count({ where: { centerId } });
  if (count >= MAX_DOMAINS) throw new HelpError('help.error.tooManyDomains');
  const language = domainLanguage(center, input.language);
  const primary = input.primary || count === 0;
  try {
    const saved = await prisma.$transaction(async (tx) => {
      if (primary) await tx.helpDomain.updateMany({ where: { centerId }, data: { primary: false } });
      return tx.helpDomain.create({ data: { centerId, host: input.host, language, primary, verifiedAt: verified ? new Date() : null } });
    });
    forgetHelp(center.slug);
    forgetHelpDomains();
    return saved;
  } catch (error) {
    if (uniqueTarget(error) !== null) throw new HelpError('help.error.domainTaken');
    throw error;
  }
}

export async function updateHelpDomain(centerId: string, domainId: string, patch: { language?: HelpLanguage | null; primary?: boolean }): Promise<HelpDomain | null> {
  const center = await centerRow(centerId);
  const row = await prisma.helpDomain.findFirst({ where: { id: domainId, centerId } });
  if (!row) return null;
  const language = patch.language === undefined ? undefined : domainLanguage(center, patch.language);
  const saved = await prisma.$transaction(async (tx) => {
    if (patch.primary) await tx.helpDomain.updateMany({ where: { centerId, id: { not: domainId } }, data: { primary: false } });
    return tx.helpDomain.update({ where: { id: domainId }, data: { ...(language !== undefined ? { language } : {}), ...(patch.primary !== undefined ? { primary: patch.primary } : {}) } });
  });
  forgetHelp(center.slug);
  forgetHelpDomains();
  return saved;
}

export async function removeHelpDomain(centerId: string, domainId: string): Promise<HelpDomain | null> {
  const center = await centerRow(centerId);
  const row = await prisma.helpDomain.findFirst({ where: { id: domainId, centerId } });
  if (!row) return null;
  await prisma.$transaction(async (tx) => {
    await tx.helpDomain.delete({ where: { id: domainId } });
    if (row.primary) {
      const next = await tx.helpDomain.findFirst({ where: { centerId }, orderBy: { createdAt: 'asc' } });
      if (next) await tx.helpDomain.update({ where: { id: next.id }, data: { primary: true } });
    }
  });
  forgetHelp(center.slug);
  forgetHelpDomains();
  return row;
}

export async function domainOfCenter(centerId: string, domainId: string): Promise<HelpDomain | null> {
  return prisma.helpDomain.findFirst({ where: { id: domainId, centerId } });
}

export async function markHelpDomain(centerId: string, domainId: string, verified: boolean): Promise<void> {
  const center = await centerRow(centerId);
  await prisma.helpDomain.updateMany({ where: { id: domainId, centerId }, data: { verifiedAt: verified ? new Date() : null } });
  forgetHelp(center.slug);
}

export async function saveSection(centerId: string, id: string | null, input: HelpSectionInput): Promise<HelpSection> {
  const center = await centerRow(centerId);
  const languages = extraLanguages(languageOf(center.language), center.languages);
  const hash = textSourceHash({ title: input.title, description: input.description });
  try {
    if (id) {
      const existing = await prisma.helpSection.findFirst({ where: { id, centerId: center.id } });
      if (!existing) throw new HelpError('help.error.sectionMissing');
      if (existing.slug !== input.slug) await guardRoute(centerId, (route) => ({ ...route, sections: route.sections.map((slug) => (slug === existing.slug ? input.slug : slug)), pages: route.pages.map((page) => (page.section === existing.slug ? { ...page, section: input.slug } : page)) }));
      const previous = sectionTextsSchema.parse(existing.texts ?? {});
      const hidden = Object.fromEntries(Object.entries(previous).filter(([code]) => !languages.includes(code as HelpLanguage)));
      const data = { ...input, texts: { ...hidden, ...keptTexts(input.texts, languages, (text) => Boolean(text.title || text.description), previous, hash, sameSectionText) } };
      const saved = await prisma.helpSection.update({ where: { id }, data });
      forgetHelp(center.slug);
      return saved;
    }
    const count = await prisma.helpSection.count({ where: { centerId: center.id } });
    if (count >= MAX_SECTIONS) throw new HelpError('help.error.tooManySections');
    await guardRoute(centerId, (route) => ({ ...route, sections: [...route.sections, input.slug] }));
    const last = await prisma.helpSection.aggregate({ where: { centerId: center.id }, _max: { position: true } });
    const saved = await prisma.helpSection.create({ data: { centerId: center.id, ...input, texts: keptTexts(input.texts, languages, (text) => Boolean(text.title || text.description), {}, hash, sameSectionText), position: (last._max.position ?? -1) + 1 } });
    forgetHelp(center.slug);
    return saved;
  } catch (error) {
    if (uniqueTarget(error) !== null) throw new HelpError('help.error.sectionSlugTaken');
    throw error;
  }
}

export async function saveSectionText(centerId: string, sectionId: string, language: HelpLanguage, text: { title: string; description: string }): Promise<HelpSection> {
  const center = await centerRow(centerId);
  if (!extraLanguages(languageOf(center.language), center.languages).includes(language)) throw new HelpError('help.error.language');
  const section = await prisma.helpSection.findFirst({ where: { id: sectionId, centerId } });
  if (!section) throw new HelpError('help.error.sectionMissing');
  const texts = sectionTextsSchema.parse(section.texts ?? {});
  const saved = await prisma.helpSection.update({ where: { id: sectionId }, data: { texts: { ...texts, [language]: { title: text.title.slice(0, 80), description: text.description.slice(0, 240), source: textSourceHash({ title: section.title, description: section.description }) } } as Prisma.InputJsonObject } });
  forgetHelp(center.slug);
  return saved;
}

export async function saveCenterText(centerId: string, language: HelpLanguage, text: { title: string; description: string; labels: string[] }): Promise<HelpCenter> {
  const center = await centerRow(centerId);
  if (!extraLanguages(languageOf(center.language), center.languages).includes(language)) throw new HelpError('help.error.language');
  const config = helpConfigSchema.parse(center.config ?? {});
  const texts = centerTextsSchema.parse(center.texts ?? {});
  const links = config.links.map((_, at) => (text.labels[at] ?? '').slice(0, 40));
  const contact = config.contact ? (text.labels[config.links.length] ?? '').slice(0, 40) : '';
  const saved = await prisma.helpCenter.update({ where: { id: centerId }, data: { texts: { ...texts, [language]: { title: text.title.slice(0, 120), description: text.description.slice(0, 400), links, contact, source: textSourceHash({ title: center.title, description: center.description }, labelsOf(config)) } } as Prisma.InputJsonObject } });
  forgetHelp(center.slug);
  return saved;
}

export async function deleteSection(centerId: string, id: string): Promise<HelpSection | null> {
  const center = await centerRow(centerId);
  const row = await prisma.helpSection.findFirst({ where: { id, centerId: center.id } });
  if (!row) return null;
  await guardRoute(centerId, (route) => ({ ...route, sections: route.sections.filter((slug) => slug !== row.slug), pages: route.pages.map((page) => (page.section === row.slug ? { ...page, section: null } : page)) }));
  await prisma.helpSection.delete({ where: { id } });
  forgetHelp(center.slug);
  return row;
}

async function swap<T extends { id: string; position: number }>(rows: T[], id: string, direction: -1 | 1, update: (id: string, position: number) => Prisma.PrismaPromise<unknown>): Promise<boolean> {
  const index = rows.findIndex((row) => row.id === id);
  const other = rows[index + direction];
  if (index < 0 || !other) return false;
  const ordered = rows.map((row, at) => ({ id: row.id, position: at }));
  ordered[index].position = index + direction;
  ordered[index + direction].position = index;
  await prisma.$transaction(ordered.map((row) => update(row.id, row.position)));
  return true;
}

export async function moveSection(centerId: string, id: string, direction: -1 | 1): Promise<boolean> {
  const center = await centerRow(centerId);
  const rows = await prisma.helpSection.findMany({ where: { centerId: center.id }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], select: { id: true, position: true } });
  const moved = await swap(rows, id, direction, (rowId, position) => prisma.helpSection.update({ where: { id: rowId }, data: { position } }));
  if (moved) forgetHelp(center.slug);
  return moved;
}

async function sectionSlug(centerId: string, sectionId: string | null): Promise<string | null> {
  if (!sectionId) return null;
  const section = await prisma.helpSection.findFirst({ where: { id: sectionId, centerId }, select: { slug: true } });
  if (!section) throw new HelpError('help.error.sectionMissing');
  return section.slug;
}

export async function savePage(centerId: string, id: string | null, input: HelpPageInput, userId: string | null): Promise<HelpPage> {
  const center = await centerRow(centerId);
  const section = await sectionSlug(center.id, input.sectionId);
  const data = { slug: input.slug, title: input.title, summary: input.summary, kind: input.kind, body: input.body, tags: input.tags, sectionId: input.sectionId, path: input.path, updatedById: userId };
  try {
    if (id) {
      const existing = await prisma.helpPage.findFirst({ where: { id, centerId: center.id } });
      if (!existing) throw new HelpError('help.error.pageMissing');
      await guardRoute(centerId, (route) => ({ ...route, pages: route.pages.map((page) => (page.slug === existing.slug ? { ...page, slug: input.slug, section, path: input.path } : page)) }));
      const moved = existing.sectionId !== input.sectionId;
      const last = moved ? await prisma.helpPage.aggregate({ where: { centerId: center.id, sectionId: input.sectionId }, _max: { position: true } }) : null;
      const saved = await prisma.helpPage.update({ where: { id }, data: { ...data, ...(last ? { position: (last._max.position ?? -1) + 1 } : {}) } });
      forgetHelp(center.slug);
      return saved;
    }
    const count = await prisma.helpPage.count({ where: { centerId: center.id } });
    if (count >= MAX_PAGES) throw new HelpError('help.error.tooManyPages');
    await guardRoute(centerId, (route) => ({ ...route, pages: [...route.pages.filter((page) => page.slug !== input.slug), { slug: input.slug, section, path: input.path, paths: {} }] }));
    const last = await prisma.helpPage.aggregate({ where: { centerId: center.id, sectionId: input.sectionId }, _max: { position: true } });
    return await prisma.helpPage.create({ data: { centerId: center.id, ...data, position: (last._max.position ?? -1) + 1 } });
  } catch (error) {
    const target = uniqueTarget(error);
    if (target !== null) throw new HelpError(target.includes('path') ? 'help.error.pathTaken' : 'help.error.pageSlugTaken');
    throw error;
  }
}

export async function pageOf(centerId: string, id: string): Promise<(HelpPage & { translations: HelpPageTranslation[] }) | null> {
  return prisma.helpPage.findFirst({ where: { id, centerId }, include: { translations: { orderBy: { language: 'asc' } } } });
}

function withPath(paths: Partial<Record<HelpLanguage, string>>, language: HelpLanguage, path: string | null): Partial<Record<HelpLanguage, string>> {
  const next = { ...paths };
  if (path) next[language] = path;
  else delete next[language];
  return next;
}

async function translatable(centerId: string, pageId: string, language: HelpLanguage): Promise<{ center: HelpCenter; page: HelpPage }> {
  const center = await centerRow(centerId);
  if (!extraLanguages(languageOf(center.language), center.languages).includes(language)) throw new HelpError('help.error.language');
  const page = await prisma.helpPage.findFirst({ where: { id: pageId, centerId: center.id } });
  if (!page) throw new HelpError('help.error.pageMissing');
  return { center, page };
}

export async function saveTranslation(centerId: string, pageId: string, language: HelpLanguage, input: HelpTranslationInput, userId: string | null): Promise<HelpPageTranslation> {
  const { center, page } = await translatable(centerId, pageId, language);
  const existing = await prisma.helpPageTranslation.findUnique({ where: { pageId_language: { pageId, language } } });
  if ((existing?.path ?? null) !== input.path) await guardRoute(centerId, (route) => ({ ...route, pages: route.pages.map((item) => (item.slug === page.slug ? { ...item, paths: withPath(item.paths, language, input.path) } : item)) }));
  const data = { title: input.title, summary: input.summary, body: input.body, tags: input.tags, path: input.path, updatedById: userId, ...(input.synced || !existing ? { sourceHash: pageSourceHash(page) } : {}) };
  const saved = await prisma.helpPageTranslation.upsert({ where: { pageId_language: { pageId, language } }, create: { pageId, language, ...data }, update: data });
  forgetHelp(center.slug);
  return saved;
}

export async function saveTranslationDraft(centerId: string, pageId: string, language: HelpLanguage, draft: { title: string; summary: string | null; tags: string[]; body: string }, sourceHashValue: string, publish: boolean, userId: string | null): Promise<HelpPageTranslation> {
  const { center, page } = await translatable(centerId, pageId, language);
  const data = { title: draft.title, summary: draft.summary, body: draft.body, tags: draft.tags, sourceHash: sourceHashValue, updatedById: userId, ...(publish && draft.body.trim() ? { published: snapshotOf(draft, page.kind), publishedAt: new Date() } : {}) };
  const saved = await prisma.helpPageTranslation.upsert({ where: { pageId_language: { pageId, language } }, create: { pageId, language, ...data }, update: data });
  forgetHelp(center.slug);
  return saved;
}

export async function markTranslationsSynced(centerId: string, items: readonly { pageId: string; language: HelpLanguage }[]): Promise<number> {
  const center = await centerRow(centerId);
  const pages = await prisma.helpPage.findMany({ where: { centerId, id: { in: [...new Set(items.map((item) => item.pageId))] } } });
  let count = 0;
  for (const item of items) {
    const page = pages.find((row) => row.id === item.pageId);
    if (!page) continue;
    const updated = await prisma.helpPageTranslation.updateMany({ where: { pageId: page.id, language: item.language }, data: { sourceHash: pageSourceHash(page) } });
    count += updated.count;
  }
  if (count) forgetHelp(center.slug);
  return count;
}

export async function deleteTranslation(centerId: string, pageId: string, language: HelpLanguage): Promise<HelpPageTranslation | null> {
  const { center } = await translatable(centerId, pageId, language);
  const row = await prisma.helpPageTranslation.findUnique({ where: { pageId_language: { pageId, language } } });
  if (!row) return null;
  await prisma.helpPageTranslation.delete({ where: { id: row.id } });
  forgetHelp(center.slug);
  return row;
}

export async function publishTranslation(centerId: string, pageId: string, language: HelpLanguage, live: boolean): Promise<HelpPageTranslation | null> {
  const { center, page } = await translatable(centerId, pageId, language);
  const row = await prisma.helpPageTranslation.findUnique({ where: { pageId_language: { pageId, language } } });
  if (!row) return null;
  if (live && !row.body.trim()) throw new HelpError('help.error.emptyBody');
  const saved = await prisma.helpPageTranslation.update({ where: { id: row.id }, data: live ? { published: snapshotOf(row, page.kind), publishedAt: new Date() } : { published: Prisma.DbNull, publishedAt: null } });
  forgetHelp(center.slug);
  return saved;
}

export async function publishTranslations(centerId: string, items: readonly { pageId: string; language: HelpLanguage }[]): Promise<number> {
  const center = await centerRow(centerId);
  const languages = extraLanguages(languageOf(center.language), center.languages);
  const at = new Date();
  let count = 0;
  for (const item of items) {
    if (!languages.includes(item.language)) continue;
    const row = await prisma.helpPageTranslation.findFirst({ where: { pageId: item.pageId, language: item.language, page: { centerId } }, include: { page: { select: { kind: true } } } });
    if (!row || !row.body.trim() || (row.published !== null && !translationChanged(row, row.page.kind))) continue;
    await prisma.helpPageTranslation.update({ where: { id: row.id }, data: { published: snapshotOf(row, row.page.kind), publishedAt: at } });
    count += 1;
  }
  if (count) forgetHelp(center.slug);
  return count;
}

export async function deletePage(centerId: string, id: string): Promise<HelpPage | null> {
  const center = await centerRow(centerId);
  const row = await prisma.helpPage.findFirst({ where: { id, centerId: center.id } });
  if (!row) return null;
  await prisma.helpPage.delete({ where: { id } });
  forgetHelp(center.slug);
  return row;
}

export async function movePage(centerId: string, id: string, direction: -1 | 1): Promise<boolean> {
  const center = await centerRow(centerId);
  const page = await prisma.helpPage.findFirst({ where: { id, centerId: center.id }, select: { sectionId: true } });
  if (!page) return false;
  const rows = await prisma.helpPage.findMany({ where: { centerId: center.id, sectionId: page.sectionId }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], select: { id: true, position: true } });
  const moved = await swap(rows, id, direction, (rowId, position) => prisma.helpPage.update({ where: { id: rowId }, data: { position } }));
  if (moved) forgetHelp(center.slug);
  return moved;
}

export async function publishPage(centerId: string, id: string, live: boolean): Promise<HelpPage | null> {
  const center = await centerRow(centerId);
  const row = await prisma.helpPage.findFirst({ where: { id, centerId: center.id } });
  if (!row) return null;
  if (live && !row.body.trim()) throw new HelpError('help.error.emptyBody');
  const saved = await prisma.helpPage.update({
    where: { id },
    data: live ? { published: snapshotOf(row, row.kind), publishedAt: new Date() } : { published: Prisma.DbNull, publishedAt: null },
  });
  forgetHelp(center.slug);
  return saved;
}

export async function publishAll(centerId: string): Promise<number> {
  const center = await centerRow(centerId);
  const languages = extraLanguages(languageOf(center.language), center.languages);
  const rows = await prisma.helpPage.findMany({ where: { centerId: center.id }, include: { translations: { where: { language: { in: languages } } } } });
  const due = rows.filter((row) => row.body.trim() && (row.published === null || pageChanged(row)));
  const dueTranslations = rows.flatMap((row) => row.translations.filter((translation) => translation.body.trim() && (translation.published === null || translationChanged(translation, row.kind))).map((translation) => ({ translation, kind: row.kind })));
  const at = new Date();
  await prisma.$transaction([
    ...due.map((row) => prisma.helpPage.update({ where: { id: row.id }, data: { published: snapshotOf(row, row.kind), publishedAt: at } })),
    ...dueTranslations.map(({ translation, kind }) => prisma.helpPageTranslation.update({ where: { id: translation.id }, data: { published: snapshotOf(translation, kind), publishedAt: at } })),
  ]);
  const count = due.length + dueTranslations.length;
  if (count) forgetHelp(center.slug);
  return count;
}

export interface PlanInput {
  title: string;
  slug: string;
  description: string | null;
  icon: HelpIcon | null;
  pages: HelpPageInput[];
}

export async function applyHelpPlan(centerId: string, sections: readonly PlanInput[], userId: string | null): Promise<{ sections: number; pages: number }> {
  const center = await centerRow(centerId);
  const [existingSections, existingPages, route] = await Promise.all([
    prisma.helpSection.findMany({ where: { centerId: center.id }, select: { id: true, slug: true, position: true } }),
    prisma.helpPage.findMany({ where: { centerId: center.id }, select: { slug: true } }),
    fullRoute(centerId),
  ]);
  const wanted = sections.reduce((sum, section) => sum + section.pages.length, 0);
  const newSections = sections.filter((section) => !existingSections.some((row) => row.slug === section.slug)).length;
  if (existingSections.length + newSections > MAX_SECTIONS) throw new HelpError('help.error.tooManySections');
  if (existingPages.length + wanted > MAX_PAGES) throw new HelpError('help.error.tooManyPages');
  const taken = new Set(existingPages.map((row) => row.slug));
  const slugOf = (slug: string) => {
    let candidate = slug;
    for (let suffix = 2; taken.has(candidate); suffix += 1) candidate = `${slug.slice(0, 60)}-${suffix}`;
    taken.add(candidate);
    return candidate;
  };
  const planned = sections.map((section) => ({ ...section, pages: section.pages.map((page) => ({ ...page, slug: slugOf(page.slug) })) }));
  const working: RouteCenter = { ...route, sections: [...new Set([...route.sections, ...planned.map((section) => section.slug)])], pages: [...route.pages] };
  const existingProblems = routeProblems(route);
  for (const section of planned) {
    for (const page of section.pages) {
      const candidate = { slug: page.slug, section: section.slug, path: page.path, paths: {} };
      const next = { ...working, pages: [...working.pages, candidate] };
      const clash = page.path && routeProblems(next).some((problem) => !sameProblems(existingProblems, problem) && problem.pages.includes(page.slug));
      if (clash) page.path = null;
      working.pages.push({ ...candidate, path: page.path });
    }
  }
  if (routeProblems(working).some((problem) => !sameProblems(existingProblems, problem))) throw new HelpError('help.error.pathTaken');
  let sectionPosition = existingSections.reduce((max, row) => Math.max(max, row.position), -1);
  let createdSections = 0;
  let createdPages = 0;
  await prisma.$transaction(async (tx) => {
    for (const section of planned) {
      let target = existingSections.find((row) => row.slug === section.slug)?.id ?? null;
      if (!target) {
        sectionPosition += 1;
        const created = await tx.helpSection.create({ data: { centerId: center.id, slug: section.slug, title: section.title, description: section.description, icon: section.icon, position: sectionPosition } });
        target = created.id;
        createdSections += 1;
      }
      const last = await tx.helpPage.aggregate({ where: { centerId: center.id, sectionId: target }, _max: { position: true } });
      let position = last._max.position ?? -1;
      for (const page of section.pages) {
        position += 1;
        await tx.helpPage.create({ data: { centerId: center.id, sectionId: target, slug: page.slug, title: page.title, summary: page.summary, kind: page.kind, body: page.body, tags: page.tags, path: page.path, position, updatedById: userId } });
        createdPages += 1;
      }
    }
  });
  forgetHelp(center.slug);
  return { sections: createdSections, pages: createdPages };
}
