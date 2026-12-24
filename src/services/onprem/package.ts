import type { Licence, ProductRelease } from '@prisma/client';
import { TOOL_FILE } from '@/core/onprem/mail';
import { translateDynamic } from '@/shared/i18n/translate';
import { spkiOf } from './crypto';
import { OnpremError } from './errors';
import type { InstallationWithProduct } from './installations';
import { trustedKeys } from './keys';
import { currentLicence, markDelivered } from './licences';
import { localeOf } from './mails';
import { readContent, releaseFile } from './releases';
import type { TarFile } from './tar';
import { tarOf } from './tar';
import { readTool } from './tool';
import { prisma } from '@/services/db/client';

const text = (value: string) => new Uint8Array(Buffer.from(value, 'utf8'));

export function licenceFileName(installation: InstallationWithProduct): string {
  return `${installation.product.slug}-licence.jwt`;
}

export function packageName(installation: InstallationWithProduct, release: Pick<ProductRelease, 'version'> | null): string {
  return `${installation.product.slug}-${release ? release.version : 'setup'}.tar`;
}

async function profile(installation: InstallationWithProduct): Promise<string> {
  const [licence, release, servers] = await Promise.all([
    trustedKeys(installation.productId, 'licence'),
    trustedKeys(installation.productId, 'release'),
    prisma.installationServer.findMany({ where: { installationId: installation.id }, orderBy: [{ position: 'asc' }, { name: 'asc' }], select: { id: true, name: true, role: true } }),
  ]);
  const wire = (keys: { kid: string; publicKey: string }[]) => keys.map((key) => ({ kid: key.kid, spki: spkiOf(key.publicKey) }));
  return `${JSON.stringify(
    {
      kind: 'wizmoni-onprem-setup',
      installation: { id: installation.id, customer: installation.customer, product: installation.product.slug, name: installation.product.name, language: installation.language },
      servers,
      keys: { licence: wire(licence), release: wire(release) },
    },
    null,
    2,
  )}\n`;
}

export interface OfflinePackage {
  name: string;
  data: Uint8Array<ArrayBuffer>;
  release: ProductRelease | null;
  licence: Licence | null;
}

export async function buildPackage(installation: InstallationWithProduct, releaseId: string | null): Promise<OfflinePackage> {
  const release = releaseId ? await prisma.productRelease.findFirst({ where: { id: releaseId, productId: installation.productId } }) : null;
  if (releaseId && !release) throw new OnpremError('products.error.releaseMissing');
  if (release && (release.state === 'draft' || release.state === 'withdrawn')) throw new OnpremError('onprem.error.versionOffered', release.version);
  if (release && !release.keyId) throw new OnpremError('onprem.error.versionUnsigned', release.version);
  const [licence, tool] = await Promise.all([currentLicence(installation.id), readTool(TOOL_FILE)]);
  if (!tool) throw new OnpremError('onprem.error.toolMissing');
  const files: TarFile[] = [
    { name: 'installation.json', data: text(await profile(installation)) },
    { name: TOOL_FILE, data: tool.data, mode: 0o755 },
  ];
  if (licence) files.push({ name: 'licence.jwt', data: text(`${licence.token}\n`) });
  if (release) {
    const [manifest, signature] = await Promise.all([releaseFile(release, 'release.json'), releaseFile(release, 'release.json.sig')]);
    if (!manifest || !signature) throw new OnpremError('onprem.error.versionUnsigned', release.version);
    files.push({ name: 'release.json', data: manifest }, { name: 'release.json.sig', data: signature });
    if (readContent(release.content).bundle) {
      const bundle = await releaseFile(release, 'bundle.tar.gz');
      if (!bundle) throw new OnpremError('products.error.bundleMissing');
      files.push({ name: 'bundle.tar.gz', data: bundle });
    }
  }
  const locale = localeOf(installation.language);
  const name = packageName(installation, release);
  const params = { product: installation.product.name, customer: installation.customer, version: release?.version ?? '', file: name, tool: TOOL_FILE };
  const line = (key: string) => translateDynamic(locale, `customerPackage.${key}`, params, key);
  const steps = [line('title'), '', line('about'), '', line('setup'), `  sudo sh ${TOOL_FILE} setup ${name} --app /opt/${installation.product.slug}`, ...(release ? ['', line('images'), `  sh ${TOOL_FILE} pack ${name}`, '', line('upgrade'), `  sudo sh ${TOOL_FILE} upgrade --bundle ${name}`] : []), '', line('report'), `  sudo sh ${TOOL_FILE} report`, ''];
  files.push({ name: 'README.txt', data: text(steps.join('\n')) });
  if (licence) await markDelivered(licence);
  return { name, data: tarOf(files), release, licence };
}
