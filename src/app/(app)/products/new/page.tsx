import { loadConsoleFeature } from '@/features/access/load';
import { NewProduct } from '@/features/products/components/new-product';

export default async function NewProductPage() {
  await loadConsoleFeature('products.manage');
  return <NewProduct />;
}
