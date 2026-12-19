import type { Metadata } from 'next';
import { HelpHomeRoute, homeMetadata } from '@/features/help/site-routes';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  return homeMetadata(slug, null);
}

export default async function HelpHomePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <HelpHomeRoute slug={slug} language={null} />;
}
