'use client';

import { useRouter } from 'next/navigation';
import type { AdviceView, AdvisorData } from '@/services/bots/advisor';
import type { Locale } from '@/shared/i18n/config';
import { useTranslator } from '@/shared/i18n/provider';
import { showAddress } from '@/shared/lib/address-bar';
import { PageHead, Trail } from '@/shared/ui/primitives';
import { Advisor } from './advisor';

export function AdvisorBoard({ data, initial, locale }: { data: AdvisorData; initial: AdviceView | null; locale: Locale }) {
  const router = useRouter();
  const keep = (id: string | null) => {
    const url = new URL(window.location.href);
    if (id) url.searchParams.set('c', id);
    else url.searchParams.delete('c');
    showAddress(url);
  };
  return <Advisor data={data} initial={initial} locale={locale} onActive={keep} onChanged={() => router.refresh()} />;
}

export function AdvisorPage(props: { data: AdvisorData; initial: AdviceView | null; locale: Locale }) {
  const t = useTranslator();
  return (
    <div className="page">
      <PageHead eyebrow={<Trail steps={[{ label: t('bots.title'), href: '/bots' }]} />} title={t('bots.advisor.title')} lede={t('bots.advisor.lede')} />
      <AdvisorBoard {...props} />
    </div>
  );
}
