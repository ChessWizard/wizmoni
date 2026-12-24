'use client';

import { useState } from 'react';
import type { FleetRow, PlaceChoice, ProductView } from '@/services/onprem/view';
import { useTranslator } from '@/shared/i18n/provider';
import type { IconName } from '@/shared/ui/icons';
import { ButtonLink, Notice, PageHead, Trail } from '@/shared/ui/primitives';
import { TabNav } from '@/shared/ui/tab-nav';
import type { Flash } from '@/features/onprem/components/onprem-bits';
import { FlashNote } from '@/features/onprem/components/onprem-bits';
import type { ProductTab } from '../tabs';
import { PRODUCT_TABS } from '../tabs';
import { FleetList } from './fleet-list';
import { ProductKeys } from './product-keys';
import { ProductPlans } from './product-plans';
import { ProductReleases } from './product-releases';
import { ProductSettings } from './product-settings';

const TAB_ICON: Record<ProductTab, IconName> = { releases: 'package', installations: 'server', plans: 'list', keys: 'key', settings: 'settings' };

export interface ProductRights {
  configure: boolean;
  operate: boolean;
}

export function ProductScreen({ product, tab, fleet, stores, credentials, rights }: { product: ProductView; tab: ProductTab; fleet: { rows: FleetRow[]; hidden: number }; stores: PlaceChoice[]; credentials: PlaceChoice[]; rights: ProductRights }) {
  const t = useTranslator();
  const [note, setNote] = useState<{ tab: ProductTab; flash: Flash } | null>(null);
  const flash = note?.tab === tab ? note.flash : null;
  const onFlash = (next: Flash) => setNote(next ? { tab, flash: next } : null);
  const base = `/products/${product.id}`;
  const signs = product.keys.some((key) => key.purpose === 'licence' && key.state === 'active');
  const verifies = product.keys.some((key) => key.purpose === 'release' && key.state === 'active');
  const missing = Number(!signs) + Number(!verifies);
  return (
    <div className="page">
      <PageHead eyebrow={<Trail steps={[{ label: t('products.title'), href: '/products' }]} />} title={product.name} lede={product.description || t('products.ledeOf', { slug: product.slug })} />
      <TabNav
        label={product.name}
        items={PRODUCT_TABS.map((name) => ({
          href: name === 'releases' ? base : `${base}?tab=${name}`,
          label: (
            <>
              {t(`products.tab.${name}`)}
              {name === 'keys' && missing ? <span className="tab-count">{missing}</span> : null}
            </>
          ),
          icon: TAB_ICON[name],
          on: tab === name,
        }))}
      />
      <FlashNote flash={flash} onClose={() => setNote(null)} />
      {missing && tab !== 'keys' ? (
        <Notice tone="warn">
          <div className="row spread wrap">
            <span>{t(!signs && !verifies ? 'products.missing.both' : signs ? 'products.missing.release' : 'products.missing.licence')}</span>
            <ButtonLink href={`${base}?tab=keys`} small>
              {t('products.missing.open')}
            </ButtonLink>
          </div>
        </Notice>
      ) : null}
      {tab === 'releases' ? <ProductReleases product={product} canOperate={rights.operate} /> : null}
      {tab === 'installations' ? <FleetList rows={fleet.rows} hidden={fleet.hidden} withProduct={false} /> : null}
      {tab === 'plans' ? <ProductPlans product={product} canConfigure={rights.configure} onFlash={onFlash} /> : null}
      {tab === 'keys' ? <ProductKeys product={product} stores={stores} canConfigure={rights.configure} onFlash={onFlash} /> : null}
      {tab === 'settings' ? <ProductSettings product={product} credentials={credentials} canConfigure={rights.configure} onFlash={onFlash} /> : null}
    </div>
  );
}
