import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { HelpPageRoute, HelpSearchRoute, languageOfSegment, pageMetadata, queryOf, searchMetadata } from '@/features/help/site-routes';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ slug: string; page: string; sub: string }> }): Promise<Metadata> {
  const { slug, page, sub } = await params;
  const language = await languageOfSegment(slug, page, sub);
  if (!language) return { robots: { index: false, follow: false } };
  return sub === 'search' ? searchMetadata(slug, language) : pageMetadata(slug, sub, language);
}

export default async function HelpLanguagePage({ params, searchParams }: { params: Promise<{ slug: string; page: string; sub: string }>; searchParams: Promise<{ q?: string | string[] }> }) {
  const [{ slug, page, sub }, search] = await Promise.all([params, searchParams]);
  const language = await languageOfSegment(slug, page, sub);
  if (!language) notFound();
  return sub === 'search' ? <HelpSearchRoute slug={slug} language={language} query={queryOf(search)} /> : <HelpPageRoute slug={slug} page={sub} language={language} />;
}
