'use client';

import { SHIPPED_SDK } from '@/core/sdk/bundled';
import type { StudioPlace } from '@/core/sdk/links';
import { sdkHref, sectionHref } from '@/core/sdk/links';
import { said } from '@/core/sdk/manifest';
import type { SdkSection } from '@/core/sdk/versions';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { TabNav } from '@/shared/ui/tab-nav';
import { sectionIcon } from './part-icon';

export function SdkTabs({ open, sections = SHIPPED_SDK.sections, place = {} }: { open: '' | 'versions' | { section: string }; sections?: readonly SdkSection[]; place?: StudioPlace }) {
  const t = useTranslator();
  const locale = useLocale();
  return (
    <TabNav
      label={t('sdk.title')}
      skeleton="cards"
      items={[
        { href: sdkHref('', place), label: t('sdk.home.title'), icon: 'grid', on: open === '' },
        ...sections.map((section) => ({ href: sectionHref(section.id, place), label: said(section.name, locale), icon: sectionIcon(section), on: typeof open === 'object' && open.section === section.id })),
        { href: sdkHref('versions', { version: place.version }), label: t('sdk.versions.title'), icon: 'layers', on: open === 'versions' },
      ]}
    />
  );
}
