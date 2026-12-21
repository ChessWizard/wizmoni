import type { Metadata } from 'next';
import { notFound, permanentRedirect, redirect } from 'next/navigation';
import { helpToc, parseHelp } from '@/core/help/content';
import type { HelpLanguage } from '@/core/help/model';
import { HELP_SLUG } from '@/core/help/model';
import type { HelpResolution, HelpTarget, RouteCenter, RouteHost } from '@/core/help/routing';
import { helpHref, resolveHelpPath } from '@/core/help/routing';
import type { PublicHelp } from '@/services/help/public';
import { helpUrl, publicHelp, publicHelpPage, routeOfHelp, searchHelp } from '@/services/help/public';
import { I18nProvider } from '@/shared/i18n/provider';
import { HelpFrame, HelpHome, HelpPageView, HelpSearchView, HelpSectionView } from './components/help-site';
import { renderedAt, requestHost, siteOf } from './site-data';
import { appLocaleOf, siteTranslator } from './site-text';

const HIDDEN: Metadata = { robots: { index: false, follow: false } };

type Search = Record<string, string | string[] | undefined>;

function robots(help: PublicHelp): Metadata['robots'] {
  return help.noindex ? { index: false, follow: false } : { index: true, follow: true };
}

function alternates(help: PublicHelp, languages: readonly HelpLanguage[], target: HelpTarget, canonicalLanguage: HelpLanguage = help.language): NonNullable<Metadata['alternates']> {
  const canonical = helpUrl(help.route, target, canonicalLanguage) ?? undefined;
  if (languages.length < 2) return { canonical };
  const entries = languages.flatMap((code) => {
    const url = helpUrl(help.route, target, code);
    return url ? [[code, url] as const] : [];
  });
  const fallback = helpUrl(help.route, target, help.defaultLanguage);
  return { canonical, languages: { ...Object.fromEntries(entries), ...(fallback ? { 'x-default': fallback } : {}) } };
}

function decoded(segments: readonly string[]): string[] {
  return segments.map((segment) => {
    try {
      return decodeURIComponent(segment);
    } catch {
      return segment;
    }
  });
}

async function resolved(slug: string, segments: readonly string[]): Promise<{ route: RouteCenter; host: RouteHost; resolution: HelpResolution } | null> {
  if (!HELP_SLUG.test(slug)) return null;
  const route = await routeOfHelp(slug).catch(() => null);
  if (!route) return null;
  const host = await requestHost();
  return { route, host, resolution: resolveHelpPath(decoded(segments), route, host) };
}

export function queryOf(search: { q?: string | string[] }): string {
  return (Array.isArray(search.q) ? search.q[0] : search.q)?.slice(0, 200).trim() ?? '';
}

function redirectTo(route: RouteCenter, host: RouteHost, resolution: Extract<HelpResolution, { kind: 'redirect' }>, search: Search): string {
  const to = resolution.to;
  if ('url' in to) return to.url;
  const query = queryOf(search);
  if ('path' in to) {
    const base = host.host === null ? `/help/${route.slug}` : route.routing.basePath;
    const path = `${base}${to.path === '/' ? '' : to.path}` || '/';
    return query && to.path.replace(/\/+$/, '').endsWith(`/${route.routing.searchPath}`) ? `${path}?q=${encodeURIComponent(query)}` : path;
  }
  const target = to.target.kind === 'search' && query ? { ...to.target, query } : to.target;
  return helpHref(route, target, to.language, host);
}

export async function helpMetadata(slug: string, segments: readonly string[]): Promise<Metadata> {
  const found = await resolved(slug, segments);
  if (!found) return HIDDEN;
  const { resolution } = found;
  if (resolution.kind === 'notFound' || resolution.kind === 'redirect') return HIDDEN;
  const help = await publicHelp(slug, resolution.language).catch(() => null);
  if (!help) return HIDDEN;
  if (resolution.kind === 'home') return { title: { absolute: help.title }, description: help.description ?? undefined, robots: robots(help), alternates: alternates(help, help.languages, { kind: 'home' }) };
  if (resolution.kind === 'search') {
    const t = siteTranslator(help.language);
    return { title: { absolute: `${t('help.site.searchTitle')} · ${help.title}` }, robots: { index: false, follow: true } };
  }
  if (resolution.kind === 'section') {
    const section = help.sections.find((item) => item.slug === resolution.section);
    if (!section) return HIDDEN;
    return { title: { absolute: `${section.title} · ${help.title}` }, description: section.description ?? help.description ?? undefined, robots: robots(help), alternates: alternates(help, help.languages, { kind: 'section', section: section.slug }) };
  }
  const page = await publicHelpPage(slug, resolution.page, resolution.language).catch(() => null);
  if (!page) return HIDDEN;
  const target: HelpTarget = { kind: 'page', page: page.page.slug };
  return { title: { absolute: `${page.page.title} · ${help.title}` }, description: page.page.summary ?? help.description ?? undefined, robots: robots(help), alternates: alternates(help, page.page.languages, target, page.page.language !== help.language ? page.page.language : help.language) };
}

export async function HelpRoute({ slug, segments, search }: { slug: string; segments: readonly string[]; search: Search }) {
  const found = await resolved(slug, segments);
  if (!found) notFound();
  const { resolution, route, host } = found;
  if (resolution.kind === 'notFound') notFound();
  if (resolution.kind === 'redirect') {
    const to = redirectTo(route, host, resolution, search);
    if (resolution.permanent) permanentRedirect(to);
    redirect(to);
  }
  const site = await siteOf(slug, resolution.language, host);
  if (!site) notFound();
  const { help, links, t } = site;
  const wrap = (current: HelpTarget, body: React.ReactNode) => (
    <I18nProvider locale={appLocaleOf(help.language)} renderedAt={renderedAt()}>
      <HelpFrame help={help} links={links} t={t} current={current}>
        {body}
      </HelpFrame>
    </I18nProvider>
  );
  if (resolution.kind === 'home') return wrap({ kind: 'home' }, <HelpHome help={help} links={links} t={t} />);
  if (resolution.kind === 'search') {
    const query = queryOf(search);
    const result = await searchHelp(help.slug, query, 20, resolution.language);
    return wrap({ kind: 'search' }, <HelpSearchView help={help} query={query} terms={result?.terms ?? []} hits={result?.hits ?? []} links={links} t={t} />);
  }
  if (resolution.kind === 'section') {
    const section = help.sections.find((item) => item.slug === resolution.section);
    if (!section) notFound();
    return wrap({ kind: 'section', section: section.slug }, <HelpSectionView help={help} section={section} links={links} t={t} />);
  }
  const page = await publicHelpPage(slug, resolution.page, resolution.language).catch(() => null);
  if (!page) notFound();
  const blocks = parseHelp(page.body);
  return wrap({ kind: 'page', page: page.page.slug }, <HelpPageView help={help} page={page.page} blocks={blocks} toc={helpToc(blocks)} section={page.section} previous={page.previous} next={page.next} links={links} t={t} />);
}
