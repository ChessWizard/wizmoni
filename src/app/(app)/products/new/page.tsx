import { notFound } from 'next/navigation';
import { permits } from '@/core/auth/claims';
import { accessFor } from '@/services/auth/claims';
import { requireUser } from '@/services/auth/guard';
import { NewProduct } from '@/features/products/components/new-product';

export default async function NewProductPage() {
  const user = await requireUser();
  if (!permits(await accessFor(user, user.role), 'products', 'configure')) notFound();
  return <NewProduct />;
}
