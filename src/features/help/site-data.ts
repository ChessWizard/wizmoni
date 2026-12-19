import { cookies, headers } from 'next/headers';
import type { HelpLanguage } from '@/core/help/model';
import { HELP_DOMAIN_HEADER, HELP_SLUG } from '@/core/help/model';
import type { PublicHelp } from '@/services/help/public';
import { publicHelp } from '@/services/help/public';
import type { Translator } from '@/shared/i18n/translate';
import type { SitePaths } from './components/help-site';
import { sitePaths } from './components/help-site';
import { siteTranslator } from './site-text';

export function renderedAt(): number {
  return Date.now();
}

export async function siteOf(slug: string, language: HelpLanguage | null = null): Promise<{ help: PublicHelp; paths: SitePaths; t: Translator } | null> {
  if (!HELP_SLUG.test(slug)) return null;
  const help = await publicHelp(slug, language);
  if (!help) return null;
  const onDomain = Boolean((await headers()).get(HELP_DOMAIN_HEADER));
  return { help, paths: sitePaths(help.slug, onDomain, help.prefix), t: siteTranslator(help.language) };
}

export async function followsSystemTheme(): Promise<boolean> {
  return !(await cookies()).has('wizmoni_theme');
}
