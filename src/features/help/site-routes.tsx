import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { helpToc, parseHelp } from '@/core/help/content';
import type { HelpLanguage } from '@/core/help/model';
import { HELP_SLUG } from '@/core/help/model';
import { isLanguage } from '@/core/languages/model';
import type { PublicHelp } from '@/services/help/public';
import { helpUrl, publicHelp, publicHelpPage, searchHelp } from '@/services/help/public';
import { I18nProvider } from '@/shared/i18n/provider';
import { HelpFrame, HelpHome, HelpPageView, HelpSearchView } from './components/help-site';
import { renderedAt, siteOf } from './site-data';
import { appLocaleOf, siteTranslator } from './site-text';

const HIDDEN: Metadata = { robots: { index: false, follow: false } };

function robots(help: PublicHelp): Metadata['robots'] {
  return help.noindex ? { index: false, follow: false } : { index: true, follow: true };
}

function urlIn(help: PublicHelp, code: HelpLanguage, page?: string): string | null {
  return helpUrl(help, page, code === help.defaultLanguage ? null : code);
}

function alternates(help: PublicHelp, languages: readonly HelpLanguage[], page?: string): NonNullable<Metadata['alternates']> {
  const canonical = urlIn(help, help.language, page) ?? undefined;
  if (languages.length < 2) return { canonical };
  const entries = languages.flatMap((code) => {
    const url = urlIn(help, code, page);
    return url ? [[code, url] as const] : [];
  });
  const fallback = urlIn(help, help.defaultLanguage, page);
  return { canonical, languages: { ...Object.fromEntries(entries), ...(fallback ? { 'x-default': fallback } : {}) } };
}

async function findPage(slug: string, page: string, language: HelpLanguage | null) {
  return HELP_SLUG.test(slug) && HELP_SLUG.test(page) ? publicHelpPage(slug, page, language).catch(() => null) : null;
}

export async function homeMetadata(slug: string, language: HelpLanguage | null): Promise<Metadata> {
  const help = HELP_SLUG.test(slug) ? await publicHelp(slug, language).catch(() => null) : null;
  if (!help) return HIDDEN;
  return { title: { absolute: help.title }, description: help.description ?? undefined, robots: robots(help), alternates: alternates(help, help.languages) };
}

export async function pageMetadata(slug: string, page: string, language: HelpLanguage | null): Promise<Metadata> {
  const found = await findPage(slug, page, language);
  if (!found) return HIDDEN;
  const { help } = found;
  const links = alternates(help, found.page.languages, found.page.slug);
  if (found.page.language !== help.language) links.canonical = urlIn(help, found.page.language, found.page.slug) ?? undefined;
  return { title: { absolute: `${found.page.title} · ${help.title}` }, description: found.page.summary ?? help.description ?? undefined, robots: robots(help), alternates: links };
}

export async function searchMetadata(slug: string, language: HelpLanguage | null): Promise<Metadata> {
  const help = HELP_SLUG.test(slug) ? await publicHelp(slug, language).catch(() => null) : null;
  const t = siteTranslator(help?.language ?? 'en');
  return { title: { absolute: help ? `${t('help.site.searchTitle')} · ${help.title}` : t('help.site.searchTitle') }, robots: { index: false, follow: true } };
}

export async function languageOfSegment(slug: string, segment: string, rest: string | null = null): Promise<HelpLanguage | null> {
  if (!isLanguage(segment) || !HELP_SLUG.test(slug)) return null;
  if (await publicHelp(slug, segment).catch(() => null)) return segment;
  const base = await siteOf(slug).catch(() => null);
  if (base?.help.defaultLanguage === segment) permanentRedirect(rest === 'search' ? base.paths.search : rest && HELP_SLUG.test(rest) ? base.paths.page(rest) : base.paths.home);
  return null;
}

export async function HelpHomeRoute({ slug, language }: { slug: string; language: HelpLanguage | null }) {
  const site = await siteOf(slug, language);
  if (!site) notFound();
  return (
    <I18nProvider locale={appLocaleOf(site.help.language)} renderedAt={renderedAt()}>
      <HelpFrame help={site.help} paths={site.paths} t={site.t} current={null}>
        <HelpHome help={site.help} paths={site.paths} t={site.t} />
      </HelpFrame>
    </I18nProvider>
  );
}

export async function HelpPageRoute({ slug, page, language }: { slug: string; page: string; language: HelpLanguage | null }) {
  const [site, found] = await Promise.all([siteOf(slug, language), findPage(slug, page, language)]);
  if (!site || !found) notFound();
  const blocks = parseHelp(found.body);
  return (
    <I18nProvider locale={appLocaleOf(site.help.language)} renderedAt={renderedAt()}>
      <HelpFrame help={site.help} paths={site.paths} t={site.t} current={found.page.slug}>
        <HelpPageView help={site.help} page={found.page} blocks={blocks} toc={helpToc(blocks)} section={found.section} previous={found.previous} next={found.next} paths={site.paths} t={site.t} />
      </HelpFrame>
    </I18nProvider>
  );
}

export async function HelpSearchRoute({ slug, language, query }: { slug: string; language: HelpLanguage | null; query: string }) {
  const site = await siteOf(slug, language);
  if (!site) notFound();
  const found = await searchHelp(site.help.slug, query, 20, language);
  return (
    <I18nProvider locale={appLocaleOf(site.help.language)} renderedAt={renderedAt()}>
      <HelpFrame help={site.help} paths={site.paths} t={site.t} current={null}>
        <HelpSearchView help={site.help} query={query} terms={found?.terms ?? []} hits={found?.hits ?? []} paths={site.paths} t={site.t} />
      </HelpFrame>
    </I18nProvider>
  );
}

export function queryOf(search: { q?: string | string[] }): string {
  return (Array.isArray(search.q) ? search.q[0] : search.q)?.slice(0, 200).trim() ?? '';
}
