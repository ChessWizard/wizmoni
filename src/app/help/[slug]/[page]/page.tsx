import type { Metadata } from 'next';
import { HelpHomeRoute, HelpPageRoute, homeMetadata, languageOfSegment, pageMetadata } from '@/features/help/site-routes';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ slug: string; page: string }> }): Promise<Metadata> {
  const { slug, page } = await params;
  const language = await languageOfSegment(slug, page);
  return language ? homeMetadata(slug, language) : pageMetadata(slug, page, null);
}

export default async function HelpArticlePage({ params }: { params: Promise<{ slug: string; page: string }> }) {
  const { slug, page } = await params;
  const language = await languageOfSegment(slug, page);
  return language ? <HelpHomeRoute slug={slug} language={language} /> : <HelpPageRoute slug={slug} page={page} language={null} />;
}
