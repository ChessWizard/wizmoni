import { revalidatePath } from 'next/cache';
import { audit } from '@/services/audit/log';
import { apiAccess } from '@/services/auth/guard';
import { readCapped } from '@/services/ingest/body';
import { onpremFailure } from '@/services/onprem/errors';
import { productOf } from '@/services/onprem/products';
import { importRelease } from '@/services/onprem/releases';
import { UPLOAD_MAX, readUpload } from '@/services/onprem/upload';

export const dynamic = 'force-dynamic';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const user = await apiAccess('products', 'operate');
  if (!user) return Response.json({ error: 'env.error.forbidden' }, { status: 401 });
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') return Response.json({ error: 'products.error.upload' }, { status: 415 });
  const { id } = await params;
  const body = await readCapped(request, UPLOAD_MAX);
  if (!body) return Response.json({ error: 'products.error.bundleSize' }, { status: 413 });
  const files = readUpload(body);
  if (!files) return Response.json({ error: 'products.error.upload' }, { status: 400 });
  try {
    const product = await productOf(id);
    const { release, warnings, repeated } = await importRelease(product, files, 'upload', user.name);
    if (!repeated) await audit('product.release.published', { product: product.name, version: release.version, key: release.keyId, source: 'upload' }, { userId: user.id });
    revalidatePath('/products', 'layout');
    return Response.json({ id: release.id, version: release.version, warnings, repeated });
  } catch (error) {
    return Response.json(onpremFailure(error, 'products.error.upload'), { status: 409 });
  }
}
