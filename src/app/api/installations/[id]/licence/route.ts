import { audit } from '@/services/audit/log';
import { apiAccess } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';
import { fileResponse } from '@/services/onprem/download';
import { currentLicence, markDelivered } from '@/services/onprem/licences';
import { licenceFileName } from '@/services/onprem/package';

export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  const user = await apiAccess('onprem', 'operate', { installation: id });
  if (!user) return new Response('unauthorized', { status: 401 });
  const installation = await prisma.installation.findUnique({ where: { id }, include: { product: true } });
  const licence = installation ? await currentLicence(installation.id) : null;
  if (!installation || !licence) return new Response('not found', { status: 404 });
  await markDelivered(licence);
  await audit('onprem.licence.downloaded', { customer: installation.customer, serial: licence.serial }, { projectId: installation.projectId, userId: user.id });
  return fileResponse(licenceFileName(installation), new Uint8Array(Buffer.from(`${licence.token}\n`, 'utf8')), 'application/jwt');
}
