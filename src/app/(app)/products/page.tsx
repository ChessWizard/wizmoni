import { notFound } from 'next/navigation';
import { permits } from '@/core/auth/claims';
import { accessFor } from '@/services/auth/claims';
import { requireUser } from '@/services/auth/guard';
import { fleet, productCards } from '@/services/onprem/view';
import { ProductsScreen } from '@/features/products/components/products-screen';

export default async function ProductsPage() {
  const user = await requireUser();
  const access = await accessFor(user, user.role);
  if (!permits(access, 'products', 'view')) notFound();
  const [products, installations] = await Promise.all([productCards(), fleet(user)]);
  return <ProductsScreen products={products} fleet={installations} canConfigure={permits(access, 'products', 'configure')} />;
}
