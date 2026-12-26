'use client';

import Link from 'next/link';
import { useAllowed } from '@/features/access/components/access-provider';
import type { FleetRow, ProductCard } from '@/services/onprem/view';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { ButtonLink, Chip, Empty, PageHead } from '@/shared/ui/primitives';
import { FleetList } from './fleet-list';

export function ProductsScreen({ products, fleet }: { products: ProductCard[]; fleet: { rows: FleetRow[]; hidden: number } }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const create = allowed('products.manage') ? (
    <ButtonLink href="/products/new" variant="primary" icon="plus">
      {t('products.new')}
    </ButtonLink>
  ) : null;
  return (
    <div className="page">
      <PageHead eyebrow={t('nav.console')} title={t('products.title')} lede={t('products.lede')} actions={products.length ? create : null} />
      {products.length ? (
        <>
          <div className="grid cols-3">
            {products.map((product) => (
              <Link key={product.id} href={`/products/${product.id}`} className="panel pad stack bot-tile">
                <div className="row spread">
                  <div className="row" style={{ minWidth: 0 }}>
                    <Icon name="package" />
                    <h3 className="trunc">{product.name}</h3>
                  </div>
                  {product.newest ? <span className="mono small">{product.newest}</span> : <Chip>{t('products.card.noRelease')}</Chip>}
                </div>
                {product.description ? <p className="small bot-clamp">{product.description}</p> : null}
                <div className="row wrap">
                  <Chip tone={product.signs ? 'ok' : 'warn'}>{t(product.signs ? 'products.card.signs' : 'products.card.noSigns')}</Chip>
                  <Chip tone={product.verifies ? 'ok' : 'warn'}>{t(product.verifies ? 'products.card.verifies' : 'products.card.noVerifies')}</Chip>
                </div>
                <div className="row wrap xs muted">
                  <span>{t('products.card.installations', { count: product.installations })}</span>
                  {product.drafts ? (
                    <>
                      <span>·</span>
                      <span>{t('products.card.drafts', { count: product.drafts })}</span>
                    </>
                  ) : null}
                </div>
              </Link>
            ))}
          </div>
          <FleetList rows={fleet.rows} hidden={fleet.hidden} withProduct />
        </>
      ) : (
        <div className="panel">
          <Empty title={t('products.empty.title')} body={t('products.empty.body')} action={create} />
          <ol className="env-start">
            {(['one', 'two', 'three'] as const).map((step, index) => (
              <li key={step}>
                <span className="env-start-number">{index + 1}</span>
                <div>
                  <strong>{t(`products.empty.${step}.title`)}</strong>
                  <p className="small muted">{t(`products.empty.${step}.body`)}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
