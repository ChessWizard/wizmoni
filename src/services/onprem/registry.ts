import type { Product } from '@prisma/client';
import { ecrRegion, registryOf } from '@/core/onprem/model';
import { decryptSecret } from '@/services/auth/crypto';
import { ecrLogin } from '@/services/aws/ecr';
import { acrLogin } from '@/services/azure/acr';
import { gcpFetch } from '@/services/gcp/auth';
import { OnpremError } from './errors';

export interface RegistryLogin {
  host: string;
  username: string;
  password: string;
  expiresAt: string | null;
}

const SCOPE = 'https://www.googleapis.com/auth/cloud-platform';
const LIFETIME_SECONDS = 3600;

export function tokenUrl(account: string): string {
  return `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(account)}:generateAccessToken`;
}

export async function registryLogin(product: Pick<Product, 'registry' | 'registrySecret' | 'credentialId'>): Promise<RegistryLogin | null> {
  const registry = registryOf(product.registry);
  if (registry.kind === 'none') return null;
  if (registry.kind === 'login') {
    const password = decryptSecret(product.registrySecret);
    if (!password) throw new OnpremError('products.error.registrySecret');
    return { host: registry.host, username: registry.username, password, expiresAt: null };
  }
  if (registry.kind === 'aws') {
    const login = await ecrLogin(product.credentialId, ecrRegion(registry.host) ?? '', registry.account);
    if (!login) throw new OnpremError('products.error.registryToken');
    return { host: registry.host, ...login };
  }
  if (registry.kind === 'azure') {
    const login = await acrLogin(product.credentialId, registry.host);
    if (!login) throw new OnpremError('products.error.registryToken');
    if (login.writes) throw new OnpremError('products.error.registryWide');
    return { host: registry.host, username: login.username, password: login.password, expiresAt: login.expiresAt };
  }
  const reply = await gcpFetch<{ accessToken?: string; expireTime?: string }>(product.credentialId, tokenUrl(registry.account), { method: 'POST', body: { scope: [SCOPE], lifetime: `${LIFETIME_SECONDS}s` } });
  if (!reply.accessToken) throw new OnpremError('products.error.registryToken');
  return { host: registry.host, username: 'oauth2accesstoken', password: reply.accessToken, expiresAt: reply.expireTime ?? null };
}
