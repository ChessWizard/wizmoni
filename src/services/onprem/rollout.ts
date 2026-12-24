import type { ProductRelease } from '@prisma/client';
import { offeredTo } from '@/core/onprem/release';
import type { ReleaseState } from '@/core/onprem/release';
import { isNewer } from '@/core/onprem/version';
import { prisma } from '@/services/db/client';
import type { InstallationWithProduct } from './installations';
import { currentLicence } from './licences';
import { releaseOffered } from './notices';

export interface AffectedInstallation {
  installation: InstallationWithProduct;
  project: { id: string; name: string; slug: string };
}

export async function affectedBy(productId: string, release: Pick<ProductRelease, 'version'>, state: ReleaseState): Promise<AffectedInstallation[]> {
  const rows = await prisma.installation.findMany({ where: { productId }, include: { product: true, project: { select: { id: true, name: true, slug: true } } }, orderBy: { customer: 'asc' } });
  return rows
    .filter((row) => offeredTo(row.channel, state) && (!row.version || isNewer(release.version, row.version)))
    .map(({ project, ...installation }) => ({ installation, project }));
}

export async function announce(release: ProductRelease, from: ReleaseState): Promise<number> {
  const to = release.state as ReleaseState;
  const affected = (await affectedBy(release.productId, release, to)).filter(({ installation }) => from === 'withdrawn' || !offeredTo(installation.channel, from));
  for (const { installation } of affected) await releaseOffered(installation, release, await currentLicence(installation.id));
  return affected.length;
}
