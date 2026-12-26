import { fleet, productCards } from '@/services/onprem/view';
import { loadConsoleArea } from '@/features/access/load';
import { ProductsScreen } from '@/features/products/components/products-screen';

export default async function ProductsPage() {
  const { user } = await loadConsoleArea('products');
  const [products, installations] = await Promise.all([productCards(), fleet(user)]);
  return <ProductsScreen products={products} fleet={installations} />;
}
