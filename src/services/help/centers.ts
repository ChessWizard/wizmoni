import { Prisma } from '@prisma/client';
import type { HelpCenter, HelpPage, HelpPageTranslation, HelpSection } from '@prisma/client';
import type { CenterText, HelpCenterInput, HelpConfig, HelpIcon, HelpKind, HelpLanguage, HelpPageInput, HelpSectionInput, HelpTranslationInput, LanguageTexts, SectionText } from '@/core/help/model';
import { HELP_ICONS, HELP_KINDS, HELP_LANGUAGES, MAX_PAGES, MAX_SECTIONS, centerTextsSchema, extraLanguages, helpConfigSchema, publishedSchema, sectionTextsSchema } from '@/core/help/model';
import { sameHost } from '@/core/status/design';
import { prisma } from '@/services/db/client';
import { forgetHelp } from './public';
import { forgetHelpDomains } from './domains';

export class HelpError extends Error {}

export interface HelpSectionView {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  icon: HelpIcon | null;
  position: number;
  texts: LanguageTexts<SectionText>;
}

export interface HelpTranslationState {
  language: HelpLanguage;
  live: boolean;
  changed: boolean;
  empty: boolean;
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
  position: number;
  live: boolean;
  changed: boolean;
  empty: boolean;
  publishedAt: number | null;
  updatedAt: number;
  translations: HelpTranslationState[];
}

export interface HelpCenterView {
  id: string;
  projectId: string;
  slug: string;
  title: string;
  description: string | null;
  language: HelpLanguage;
  languages: HelpLanguage[];
  texts: LanguageTexts<CenterText>;
  enabled: boolean;
  noindex: boolean;
  domain: string | null;
  accent: string | null;
  config: HelpConfig;
  sections: HelpSectionView[];
  pages: HelpPageRow[];
}

export interface HelpPageDetail {
  id: string;
  slug: string;
  title: string;
  summary: string | null;
  kind: HelpKind;
  sectionId: string | null;
  tags: string[];
  body: string;
  live: boolean;
  changed: boolean;
  publishedAt: number | null;
  updatedAt: number;
  translations: HelpTranslationDetail[];
}

type PageWithTranslations = HelpPage & { translations?: HelpPageTranslation[] };

function pick<T extends string>(values: readonly T[], value: string | null, fallback: T): T {
  return value && (values as readonly string[]).includes(value) ? (value as T) : fallback;
}

export function languageOf(value: string | null | undefined): HelpLanguage {
  return pick<HelpLanguage>(HELP_LANGUAGES, value ?? null, 'tr');
}

export function sectionView(row: HelpSection): HelpSectionView {
  return { id: row.id, slug: row.slug, title: row.title, description: row.description, icon: row.icon ? pick<HelpIcon>(HELP_ICONS, row.icon, 'book') : null, position: row.position, texts: sectionTextsSchema.parse(row.texts ?? {}) };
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

function translationState(row: HelpPageTranslation, kind: string): HelpTranslationState {
  return { language: languageOf(row.language), live: row.published !== null, changed: row.published !== null && translationChanged(row, kind), empty: !row.body.trim(), publishedAt: row.publishedAt?.getTime() ?? null, updatedAt: row.updatedAt.getTime() };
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
    position: row.position,
    live: row.published !== null,
    changed: row.published !== null && pageChanged(row),
    empty: !row.body.trim(),
    publishedAt: row.publishedAt?.getTime() ?? null,
    updatedAt: row.updatedAt.getTime(),
    translations: (row.translations ?? []).map((translation) => translationState(translation, row.kind)),
  };
}

export function pageDetailOf(row: PageWithTranslations): HelpPageDetail {
  return {
    ...pageRow(row),
    summary: row.summary,
    tags: [...row.tags],
    body: row.body,
    translations: (row.translations ?? []).map((translation) => ({ ...translationState(translation, row.kind), title: translation.title, summary: translation.summary, tags: [...translation.tags], body: translation.body })),
  };
}

function centerView(row: HelpCenter & { sections: HelpSection[]; pages: PageWithTranslations[] }): HelpCenterView {
  const language = languageOf(row.language);
  const languages = extraLanguages(language, row.languages);
  const texts = centerTextsSchema.parse(row.texts ?? {});
  return {
    id: row.id,
    projectId: row.projectId,
    slug: row.slug,
    title: row.title,
    description: row.description,
    language,
    languages,
    texts: Object.fromEntries(languages.filter((code) => texts[code]).map((code) => [code, texts[code]])) as LanguageTexts<CenterText>,
    enabled: row.enabled,
    noindex: row.noindex,
    domain: row.domain,
    accent: row.accent,
    config: helpConfigSchema.parse(row.config ?? {}),
    sections: row.sections.map(sectionView),
    pages: row.pages.map(pageRow),
  };
}

export async function helpCenterOf(projectId: string): Promise<HelpCenterView | null> {
  const row = await prisma.helpCenter.findUnique({
    where: { projectId },
    include: { sections: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] }, pages: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], include: { translations: true } } },
  });
  return row ? centerView(row) : null;
}

function uniqueTarget(error: unknown): string | null {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return JSON.stringify(error.meta?.target ?? '');
  return null;
}

async function domainFree(domain: string | null, centerId: string | null): Promise<void> {
  if (!domain) return;
  if (sameHost(process.env.WIZMONI_URL, domain)) throw new HelpError('help.error.domainConsole');
  const [status, share, help] = await Promise.all([
    prisma.statusPage.findFirst({ where: { domain }, select: { id: true } }),
    prisma.dashboardShare.findFirst({ where: { domain }, select: { id: true } }),
    prisma.helpCenter.findFirst({ where: { domain, ...(centerId ? { id: { not: centerId } } : {}) }, select: { id: true } }),
  ]);
  if (status || share || help) throw new HelpError('help.error.domainTaken');
}

function keptTexts<T extends object>(texts: Partial<Record<HelpLanguage, T>>, languages: readonly HelpLanguage[], filled: (text: T) => boolean): Prisma.InputJsonObject {
  return Object.fromEntries(languages.filter((code) => texts[code] && filled(texts[code] as T)).map((code) => [code, texts[code]])) as Prisma.InputJsonObject;
}

function centerData(input: HelpCenterInput) {
  const languages = extraLanguages(input.language, input.languages);
  return {
    slug: input.slug,
    title: input.title,
    description: input.description,
    language: input.language,
    languages,
    texts: keptTexts(input.texts, languages, (text) => Boolean(text.title || text.description || text.contact || text.links.some(Boolean))),
    enabled: input.enabled,
    noindex: input.noindex,
    domain: input.domain,
    accent: input.accent,
    config: { links: input.links, contact: input.contact } as Prisma.InputJsonObject,
  };
}

async function switchDefault(tx: Prisma.TransactionClient, centerId: string, from: HelpLanguage, to: HelpLanguage, keep: boolean): Promise<void> {
  const rows = await tx.helpPageTranslation.findMany({ where: { language: to, page: { centerId } }, include: { page: true } });
  if (rows.length) await tx.helpPageTranslation.deleteMany({ where: { language: from, pageId: { in: rows.map((row) => row.pageId) } } });
  for (const row of rows) {
    const page = row.page;
    await tx.helpPage.update({ where: { id: page.id }, data: { title: row.title, summary: row.summary, body: row.body, tags: row.tags, published: row.published ?? Prisma.DbNull, publishedAt: row.publishedAt } });
    await tx.helpPageTranslation.update({ where: { id: row.id }, data: { language: from, title: page.title, summary: page.summary, body: page.body, tags: page.tags, published: page.published ?? Prisma.DbNull, publishedAt: page.publishedAt } });
  }
  if (keep) {
    const rest = await tx.helpPage.findMany({ where: { centerId, id: { notIn: rows.map((row) => row.pageId) } } });
    for (const page of rest) {
      const data = { title: page.title, summary: page.summary, body: page.body, tags: page.tags, published: page.published ?? Prisma.DbNull, publishedAt: page.publishedAt, updatedById: page.updatedById };
      await tx.helpPageTranslation.upsert({ where: { pageId_language: { pageId: page.id, language: from } }, create: { pageId: page.id, language: from, ...data }, update: data });
    }
  }
  const sections = await tx.helpSection.findMany({ where: { centerId } });
  for (const section of sections) {
    const texts = sectionTextsSchema.parse(section.texts ?? {});
    const target = texts[to];
    const current = { title: section.title, description: section.description ?? '' };
    if (!target?.title) {
      if (keep && !texts[from]) await tx.helpSection.update({ where: { id: section.id }, data: { texts: { ...texts, [from]: current } as Prisma.InputJsonObject } });
      continue;
    }
    const next: LanguageTexts<SectionText> = { ...texts, [from]: current };
    delete next[to];
    await tx.helpSection.update({ where: { id: section.id }, data: { title: target.title, description: target.description || null, texts: next as Prisma.InputJsonObject } });
  }
}

export async function saveHelpCenter(projectId: string, input: HelpCenterInput): Promise<HelpCenter> {
  const previous = await prisma.helpCenter.findUnique({ where: { projectId }, select: { id: true, slug: true, language: true } });
  await domainFree(input.domain, previous?.id ?? null);
  try {
    const switched = previous && previous.language !== input.language ? { from: languageOf(previous.language), to: input.language } : null;
    const saved = await prisma.$transaction(async (tx) => {
      const row = await tx.helpCenter.upsert({ where: { projectId }, create: { projectId, ...centerData(input) }, update: centerData(input) });
      if (switched) await switchDefault(tx, row.id, switched.from, switched.to, extraLanguages(input.language, input.languages).includes(switched.from));
      return row;
    });
    forgetHelp(saved.slug);
    if (previous) forgetHelp(previous.slug);
    forgetHelpDomains();
    return saved;
  } catch (error) {
    const target = uniqueTarget(error);
    if (target !== null) throw new HelpError(target.includes('domain') ? 'help.error.domainTaken' : target.includes('projectId') ? 'help.error.exists' : 'help.error.slugTaken');
    throw error;
  }
}

export async function deleteHelpCenter(projectId: string): Promise<HelpCenter | null> {
  const row = await prisma.helpCenter.findUnique({ where: { projectId } });
  if (!row) return null;
  await prisma.helpCenter.delete({ where: { id: row.id } });
  forgetHelp(row.slug);
  forgetHelpDomains();
  return row;
}

async function centerRow(projectId: string): Promise<HelpCenter> {
  const row = await prisma.helpCenter.findUnique({ where: { projectId } });
  if (!row) throw new HelpError('help.error.missing');
  return row;
}

export async function saveSection(projectId: string, id: string | null, input: HelpSectionInput): Promise<HelpSection> {
  const center = await centerRow(projectId);
  const languages = extraLanguages(languageOf(center.language), center.languages);
  try {
    if (id) {
      const existing = await prisma.helpSection.findFirst({ where: { id, centerId: center.id } });
      if (!existing) throw new HelpError('help.error.sectionMissing');
      const hidden = Object.fromEntries(Object.entries(sectionTextsSchema.parse(existing.texts ?? {})).filter(([code]) => !languages.includes(code as HelpLanguage)));
      const data = { ...input, texts: { ...hidden, ...keptTexts(input.texts, languages, (text) => Boolean(text.title || text.description)) } };
      const saved = await prisma.helpSection.update({ where: { id }, data });
      forgetHelp(center.slug);
      return saved;
    }
    const count = await prisma.helpSection.count({ where: { centerId: center.id } });
    if (count >= MAX_SECTIONS) throw new HelpError('help.error.tooManySections');
    const last = await prisma.helpSection.aggregate({ where: { centerId: center.id }, _max: { position: true } });
    const saved = await prisma.helpSection.create({ data: { centerId: center.id, ...input, texts: keptTexts(input.texts, languages, (text) => Boolean(text.title || text.description)), position: (last._max.position ?? -1) + 1 } });
    forgetHelp(center.slug);
    return saved;
  } catch (error) {
    if (uniqueTarget(error) !== null) throw new HelpError('help.error.sectionSlugTaken');
    throw error;
  }
}

export async function deleteSection(projectId: string, id: string): Promise<HelpSection | null> {
  const center = await centerRow(projectId);
  const row = await prisma.helpSection.findFirst({ where: { id, centerId: center.id } });
  if (!row) return null;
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

export async function moveSection(projectId: string, id: string, direction: -1 | 1): Promise<boolean> {
  const center = await centerRow(projectId);
  const rows = await prisma.helpSection.findMany({ where: { centerId: center.id }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], select: { id: true, position: true } });
  const moved = await swap(rows, id, direction, (rowId, position) => prisma.helpSection.update({ where: { id: rowId }, data: { position } }));
  if (moved) forgetHelp(center.slug);
  return moved;
}

async function checkSection(centerId: string, sectionId: string | null): Promise<void> {
  if (!sectionId) return;
  const section = await prisma.helpSection.findFirst({ where: { id: sectionId, centerId }, select: { id: true } });
  if (!section) throw new HelpError('help.error.sectionMissing');
}

export async function savePage(projectId: string, id: string | null, input: HelpPageInput, userId: string | null): Promise<HelpPage> {
  const center = await centerRow(projectId);
  await checkSection(center.id, input.sectionId);
  const data = { slug: input.slug, title: input.title, summary: input.summary, kind: input.kind, body: input.body, tags: input.tags, sectionId: input.sectionId, updatedById: userId };
  try {
    if (id) {
      const existing = await prisma.helpPage.findFirst({ where: { id, centerId: center.id } });
      if (!existing) throw new HelpError('help.error.pageMissing');
      const moved = existing.sectionId !== input.sectionId;
      const last = moved ? await prisma.helpPage.aggregate({ where: { centerId: center.id, sectionId: input.sectionId }, _max: { position: true } }) : null;
      const saved = await prisma.helpPage.update({ where: { id }, data: { ...data, ...(last ? { position: (last._max.position ?? -1) + 1 } : {}) } });
      forgetHelp(center.slug);
      return saved;
    }
    const count = await prisma.helpPage.count({ where: { centerId: center.id } });
    if (count >= MAX_PAGES) throw new HelpError('help.error.tooManyPages');
    const last = await prisma.helpPage.aggregate({ where: { centerId: center.id, sectionId: input.sectionId }, _max: { position: true } });
    return await prisma.helpPage.create({ data: { centerId: center.id, ...data, position: (last._max.position ?? -1) + 1 } });
  } catch (error) {
    if (uniqueTarget(error) !== null) throw new HelpError('help.error.pageSlugTaken');
    throw error;
  }
}

export async function pageOf(projectId: string, id: string): Promise<(HelpPage & { translations: HelpPageTranslation[] }) | null> {
  const center = await prisma.helpCenter.findUnique({ where: { projectId }, select: { id: true } });
  if (!center) return null;
  return prisma.helpPage.findFirst({ where: { id, centerId: center.id }, include: { translations: { orderBy: { language: 'asc' } } } });
}

async function translatable(projectId: string, pageId: string, language: HelpLanguage): Promise<{ center: HelpCenter; page: HelpPage }> {
  const center = await centerRow(projectId);
  if (!extraLanguages(languageOf(center.language), center.languages).includes(language)) throw new HelpError('help.error.language');
  const page = await prisma.helpPage.findFirst({ where: { id: pageId, centerId: center.id } });
  if (!page) throw new HelpError('help.error.pageMissing');
  return { center, page };
}

export async function saveTranslation(projectId: string, pageId: string, language: HelpLanguage, input: HelpTranslationInput, userId: string | null): Promise<HelpPageTranslation> {
  const { center } = await translatable(projectId, pageId, language);
  const data = { title: input.title, summary: input.summary, body: input.body, tags: input.tags, updatedById: userId };
  const saved = await prisma.helpPageTranslation.upsert({ where: { pageId_language: { pageId, language } }, create: { pageId, language, ...data }, update: data });
  forgetHelp(center.slug);
  return saved;
}

export async function deleteTranslation(projectId: string, pageId: string, language: HelpLanguage): Promise<HelpPageTranslation | null> {
  const { center } = await translatable(projectId, pageId, language);
  const row = await prisma.helpPageTranslation.findUnique({ where: { pageId_language: { pageId, language } } });
  if (!row) return null;
  await prisma.helpPageTranslation.delete({ where: { id: row.id } });
  forgetHelp(center.slug);
  return row;
}

export async function publishTranslation(projectId: string, pageId: string, language: HelpLanguage, live: boolean): Promise<HelpPageTranslation | null> {
  const { center, page } = await translatable(projectId, pageId, language);
  const row = await prisma.helpPageTranslation.findUnique({ where: { pageId_language: { pageId, language } } });
  if (!row) return null;
  if (live && !row.body.trim()) throw new HelpError('help.error.emptyBody');
  const saved = await prisma.helpPageTranslation.update({ where: { id: row.id }, data: live ? { published: snapshotOf(row, page.kind), publishedAt: new Date() } : { published: Prisma.DbNull, publishedAt: null } });
  forgetHelp(center.slug);
  return saved;
}

export async function deletePage(projectId: string, id: string): Promise<HelpPage | null> {
  const center = await centerRow(projectId);
  const row = await prisma.helpPage.findFirst({ where: { id, centerId: center.id } });
  if (!row) return null;
  await prisma.helpPage.delete({ where: { id } });
  forgetHelp(center.slug);
  return row;
}

export async function movePage(projectId: string, id: string, direction: -1 | 1): Promise<boolean> {
  const center = await centerRow(projectId);
  const page = await prisma.helpPage.findFirst({ where: { id, centerId: center.id }, select: { sectionId: true } });
  if (!page) return false;
  const rows = await prisma.helpPage.findMany({ where: { centerId: center.id, sectionId: page.sectionId }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], select: { id: true, position: true } });
  const moved = await swap(rows, id, direction, (rowId, position) => prisma.helpPage.update({ where: { id: rowId }, data: { position } }));
  if (moved) forgetHelp(center.slug);
  return moved;
}

export async function publishPage(projectId: string, id: string, live: boolean): Promise<HelpPage | null> {
  const center = await centerRow(projectId);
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

export async function publishAll(projectId: string): Promise<number> {
  const center = await centerRow(projectId);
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

export async function applyHelpPlan(projectId: string, sections: readonly PlanInput[], userId: string | null): Promise<{ sections: number; pages: number }> {
  const center = await centerRow(projectId);
  const [existingSections, existingPages] = await Promise.all([
    prisma.helpSection.findMany({ where: { centerId: center.id }, select: { id: true, slug: true, position: true } }),
    prisma.helpPage.findMany({ where: { centerId: center.id }, select: { slug: true } }),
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
  let sectionPosition = existingSections.reduce((max, row) => Math.max(max, row.position), -1);
  let createdSections = 0;
  let createdPages = 0;
  await prisma.$transaction(async (tx) => {
    for (const section of sections) {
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
        await tx.helpPage.create({ data: { centerId: center.id, sectionId: target, slug: slugOf(page.slug), title: page.title, summary: page.summary, kind: page.kind, body: page.body, tags: page.tags, position, updatedById: userId } });
        createdPages += 1;
      }
    }
  });
  forgetHelp(center.slug);
  return { sections: createdSections, pages: createdPages };
}
