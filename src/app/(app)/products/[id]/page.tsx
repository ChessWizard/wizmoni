import { notFound } from 'next/navigation';
import { allows } from '@/core/auth/claims';
import { credentialChoices, fleet, productView, storeChoices } from '@/services/onprem/view';
import { loadConsoleArea } from '@/features/access/load';
import { ProductScreen } from '@/features/products/components/product-screen';
import type { ProductTab } from '@/features/products/tabs';
import { PRODUCT_TABS } from '@/features/products/tabs';

const NO_FLEET = { rows: [], hidden: 0 };

export default async function ProductPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const [{ id }, query, { user, access }] = await Promise.all([params, searchParams, loadConsoleArea('products')]);
  const tab: ProductTab = (PRODUCT_TABS as readonly string[]).includes(query.tab ?? '') ? (query.tab as ProductTab) : 'releases';
  const [product, installations, stores, credentials] = await Promise.all([
    productView(id),
    tab === 'installations' ? fleet(user, id) : NO_FLEET,
    tab === 'keys' && allows(access, 'products.keys') ? storeChoices(user) : [],
    tab === 'settings' && allows(access, 'products.registry') ? credentialChoices(user) : [],
  ]);
  if (!product) notFound();
  return <ProductScreen product={product} tab={tab} fleet={installations} stores={stores} credentials={credentials} />;
}
