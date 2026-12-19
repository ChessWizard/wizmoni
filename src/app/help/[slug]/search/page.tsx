import type { Metadata } from 'next';
import { HelpSearchRoute, queryOf, searchMetadata } from '@/features/help/site-routes';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  return searchMetadata(slug, null);
}

export default async function HelpSearchPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ q?: string | string[] }> }) {
  const [{ slug }, search] = await Promise.all([params, searchParams]);
  return <HelpSearchRoute slug={slug} language={null} query={queryOf(search)} />;
}
