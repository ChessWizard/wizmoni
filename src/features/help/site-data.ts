import { cookies, headers } from 'next/headers';
import type { HelpLanguage } from '@/core/help/model';
import { HELP_DOMAIN_HEADER, HELP_SLUG } from '@/core/help/model';
import type { HelpTarget, RouteHost } from '@/core/help/routing';
import { HELP_LANGUAGE_HEADER, helpHref } from '@/core/help/routing';
import { isLanguage } from '@/core/languages/model';
import type { PublicHelp } from '@/services/help/public';
import { publicHelp } from '@/services/help/public';
import type { Translator } from '@/shared/i18n/translate';
import type { SiteLinks } from './components/help-site';
import { siteTranslator } from './site-text';

export function renderedAt(): number {
  return Date.now();
}

export async function requestHost(): Promise<RouteHost> {
  const list = await headers();
  const host = list.get(HELP_DOMAIN_HEADER);
  const language = list.get(HELP_LANGUAGE_HEADER);
  return { host: host || null, language: isLanguage(language) ? language : null };
}

export function siteLinks(help: PublicHelp, host: RouteHost): SiteLinks {
  const href = (target: HelpTarget, language: HelpLanguage = help.language) => helpHref(help.route, target, language, host);
  return {
    home: href({ kind: 'home' }),
    search: href({ kind: 'search' }),
    searchFor: (query) => href({ kind: 'search', query }),
    page: (slug, anchor) => href({ kind: 'page', page: slug, ...(anchor ? { anchor } : {}) }),
    section: (slug) => href({ kind: 'section', section: slug }),
    language: (code, target) => href(target, code),
    sectionPages: help.route.routing.pageStyle === 'section',
  };
}

export async function siteOf(slug: string, language: HelpLanguage | null = null, host: RouteHost | null = null): Promise<{ help: PublicHelp; links: SiteLinks; t: Translator; host: RouteHost } | null> {
  if (!HELP_SLUG.test(slug)) return null;
  const help = await publicHelp(slug, language);
  if (!help) return null;
  const where = host ?? (await requestHost());
  return { help, links: siteLinks(help, where), t: siteTranslator(help.language), host: where };
}

export async function followsSystemTheme(): Promise<boolean> {
  return !(await cookies()).has('wizmoni_theme');
}
