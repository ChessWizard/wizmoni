import type { Metadata } from 'next';
import { HelpRoute, helpMetadata } from '@/features/help/site-routes';

export const dynamic = 'force-dynamic';

type Params = Promise<{ slug: string; path?: string[] }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { slug, path } = await params;
  return helpMetadata(slug, path ?? []);
}

export default async function HelpSitePage({ params, searchParams }: { params: Params; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ slug, path }, search] = await Promise.all([params, searchParams]);
  return <HelpRoute slug={slug} segments={path ?? []} search={search} />;
}
