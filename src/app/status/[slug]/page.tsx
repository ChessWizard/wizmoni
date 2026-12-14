import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { STATUS_DOMAIN_HEADER, STATUS_SLUG } from '@/core/status/model';
import { branding } from '@/services/branding/branding';
import { getLocale } from '@/services/panel/locale';
import { publicStatus } from '@/services/status/page';
import { I18nProvider } from '@/shared/i18n/provider';
import { withBasePath } from '@/shared/lib/base-path';
import { StatusView } from '@/features/status/components/status-view';

export const dynamic = 'force-dynamic';

function renderedAt(): number {
  return Date.now();
}

async function load(slug: string) {
  return STATUS_SLUG.test(slug) ? publicStatus(slug) : null;
}

async function links(slug: string): Promise<{ feed: string; json: string }> {
  const onDomain = Boolean((await headers()).get(STATUS_DOMAIN_HEADER));
  return onDomain
    ? { feed: withBasePath('/feed'), json: withBasePath('/status.json') }
    : { feed: withBasePath(`/api/status/${slug}/feed`), json: withBasePath(`/api/status/${slug}`) };
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const status = await load(slug);
  if (!status) return { robots: { index: false, follow: false } };
  return {
    title: { absolute: status.title },
    description: status.description ?? undefined,
    robots: status.noindex ? { index: false, follow: false } : { index: true, follow: true },
    alternates: { ...(status.url ? { canonical: status.url } : {}), types: { 'application/atom+xml': (await links(slug)).feed } },
  };
}

export default async function StatusPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const status = await load(slug);
  if (!status) notFound();
  const [brand, locale, hrefs] = await Promise.all([branding().catch(() => null), getLocale(), links(slug)]);
  return (
    <I18nProvider locale={locale} renderedAt={renderedAt()}>
      <StatusView status={status} brandName={brand?.name ?? 'wizmoni'} feedHref={hrefs.feed} jsonHref={hrefs.json} />
    </I18nProvider>
  );
}
