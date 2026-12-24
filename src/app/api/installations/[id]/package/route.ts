import { audit } from '@/services/audit/log';
import { apiAccess } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';
import { fileResponse } from '@/services/onprem/download';
import { onpremFailure } from '@/services/onprem/errors';
import { buildPackage } from '@/services/onprem/package';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  const user = await apiAccess('onprem', 'operate', { installation: id });
  if (!user) return Response.json({ error: 'env.error.forbidden' }, { status: 401 });
  const installation = await prisma.installation.findUnique({ where: { id }, include: { product: true } });
  if (!installation) return Response.json({ error: 'onprem.error.missing' }, { status: 404 });
  try {
    const { name, data, release, licence } = await buildPackage(installation, new URL(request.url).searchParams.get('release'));
    await audit('onprem.package.downloaded', { customer: installation.customer, version: release?.version ?? null, serial: licence?.serial ?? null }, { projectId: installation.projectId, userId: user.id });
    return fileResponse(name, data, 'application/x-tar');
  } catch (error) {
    return Response.json(onpremFailure(error, 'onprem.error.package'), { status: 409 });
  }
}
