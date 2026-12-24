import { notFound } from 'next/navigation';
import { permits } from '@/core/auth/claims';
import { accessFor } from '@/services/auth/claims';
import { requireUser } from '@/services/auth/guard';
import { credentialChoices, fleet, productView, storeChoices } from '@/services/onprem/view';
import { ProductScreen } from '@/features/products/components/product-screen';
import type { ProductTab } from '@/features/products/tabs';
import { PRODUCT_TABS } from '@/features/products/tabs';

const NO_FLEET = { rows: [], hidden: 0 };

export default async function ProductPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const [{ id }, query, user] = await Promise.all([params, searchParams, requireUser()]);
  const access = await accessFor(user, user.role);
  if (!permits(access, 'products', 'view')) notFound();
  const tab: ProductTab = (PRODUCT_TABS as readonly string[]).includes(query.tab ?? '') ? (query.tab as ProductTab) : 'releases';
  const rights = { configure: permits(access, 'products', 'configure'), operate: permits(access, 'products', 'operate') };
  const [product, installations, stores, credentials] = await Promise.all([
    productView(id),
    tab === 'installations' ? fleet(user, id) : NO_FLEET,
    tab === 'keys' && rights.configure ? storeChoices(user) : [],
    tab === 'settings' && rights.configure ? credentialChoices(user) : [],
  ]);
  if (!product) notFound();
  return <ProductScreen product={product} tab={tab} fleet={installations} stores={stores} credentials={credentials} rights={rights} />;
}
