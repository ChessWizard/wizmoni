import { audit } from '@/services/audit/log';
import { prisma } from '@/services/db/client';
import { readCapped } from '@/services/ingest/body';
import { addressOf, bearerOf, failure, firstInWindow, refuse, reply } from '@/services/onprem/api';
import { productForToken } from '@/services/onprem/products';
import { importRelease } from '@/services/onprem/releases';
import { UPLOAD_MAX, readUpload } from '@/services/onprem/upload';

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  const address = addressOf(request);
  const product = await productForToken(bearerOf(request));
  if (!product) {
    if (firstInWindow(`publish:${address}`)) await audit('product.release.refused', { address });
    return refuse('A valid publishing token is required.', 401, 'token');
  }
  const body = await readCapped(request, UPLOAD_MAX);
  if (!body) return refuse('The release is too large. The bundle may be at most 16 MB.', 413, 'size');
  const files = readUpload(body);
  if (!files) return refuse('Send JSON with the base64 fields manifest, signature and, when the release has one, bundle.', 400, 'request');
  try {
    await prisma.product.update({ where: { id: product.id }, data: { publishUsedAt: new Date() } });
    const { release, warnings, repeated } = await importRelease(product, files, 'ci', null);
    if (!repeated) await audit('product.release.published', { product: product.name, version: release.version, key: release.keyId, source: 'ci', address });
    return reply({ id: release.id, version: release.version, state: release.state, warnings, repeated }, repeated ? 200 : 201);
  } catch (error) {
    return failure(error);
  }
}
