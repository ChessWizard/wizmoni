'use client';

import { useTranslator } from '@/shared/i18n/provider';
import { PageHead, Panel, Trail } from '@/shared/ui/primitives';
import { ProductForm } from './product-form';

export function NewProduct() {
  const t = useTranslator();
  return (
    <div className="page">
      <PageHead eyebrow={<Trail steps={[{ label: t('products.title'), href: '/products' }]} />} title={t('products.newTitle')} lede={t('products.newLede')} />
      <Panel>
        <ProductForm product={null} />
      </Panel>
    </div>
  );
}
