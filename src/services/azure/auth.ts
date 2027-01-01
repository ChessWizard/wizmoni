import { createHash, createPrivateKey, createSign, randomUUID, X509Certificate } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { AzureCloud, AzureHosts } from '@/core/azure/places';
import { AZURE_HOSTS } from '@/core/azure/places';
import type { AzureConnection } from '@/core/providers/registry';
import { azureConnectionSchema } from '@/core/providers/registry';
import { decryptSecret } from '@/services/auth/crypto';
import { prisma } from '@/services/db/client';

export interface AzureAccess {
  token: string;
  cloud: AzureCloud;
  hosts: AzureHosts;
  /** The subscription the connection names, for whatever does not name one itself. */
  subscription: string;
}

interface Token {
  token: string;
  expiresAt: number;
}

const LOCAL_MS = 5_000;
const ASSERTION = 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer';
const tokens = new Map<string, Token>();
const asking = new Map<string, Promise<Token>>();

async function readToken(response: Response, what: string): Promise<Token> {
  const body = (await response.json().catch(() => ({}))) as { access_token?: unknown; expires_in?: unknown; expires_on?: unknown; error?: unknown; error_description?: unknown; message?: unknown };
  if (!response.ok || typeof body.access_token !== 'string') {
    const said = String(body.error_description ?? body.message ?? (typeof body.error === 'string' ? body.error : '') ?? '').split(/\r?\n/)[0];
    throw new Error(`${what}: ${said || `answered ${response.status}`}`);
  }
  const lasting = Number(body.expires_in);
  const until = Number(body.expires_on) * 1000;
  return { token: body.access_token, expiresAt: Number.isFinite(lasting) && lasting > 0 ? Date.now() + lasting * 1000 : Number.isFinite(until) && until > 0 ? until : Date.now() + 10 * 60_000 };
}

async function exchange(hosts: AzureHosts, tenant: string, scope: string, input: Record<string, string>): Promise<Token> {
  const response = await fetch(`${hosts.login}/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', scope, ...input }),
    signal: AbortSignal.timeout(15_000),
  });
  return readToken(response, 'token exchange failed');
}

const json64 = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url');

/** A signed statement of who asks, for an application that signs in with a certificate instead of a password. */
export function clientAssertion(input: { audience: string; clientId: string; certificate: string; key: string }, now = Date.now()): string {
  const print = createHash('sha256').update(new X509Certificate(input.certificate).raw).digest('base64url');
  const seconds = Math.floor(now / 1000);
  const text = `${json64({ alg: 'RS256', typ: 'JWT', 'x5t#S256': print })}.${json64({ aud: input.audience, iss: input.clientId, sub: input.clientId, jti: randomUUID(), nbf: seconds - 60, iat: seconds, exp: seconds + 600 })}`;
  return `${text}.${createSign('RSA-SHA256').update(text).sign(createPrivateKey(input.key)).toString('base64url')}`;
}

async function managed(hosts: AzureHosts, scope: string, clientId: string | undefined, env: NodeJS.ProcessEnv): Promise<Token> {
  if (env.AZURE_FEDERATED_TOKEN_FILE && env.AZURE_TENANT_ID && (clientId || env.AZURE_CLIENT_ID)) {
    const proof = (await readFile(env.AZURE_FEDERATED_TOKEN_FILE, 'utf8')).trim();
    return exchange(hosts, env.AZURE_TENANT_ID, scope, { client_id: clientId || env.AZURE_CLIENT_ID!, client_assertion_type: ASSERTION, client_assertion: proof });
  }
  const resource = scope.replace(/\/\.default$/, '');
  if (env.IDENTITY_ENDPOINT && env.IDENTITY_HEADER) {
    const url = new URL(env.IDENTITY_ENDPOINT);
    url.search = new URLSearchParams({ resource, 'api-version': '2019-08-01', ...(clientId ? { client_id: clientId } : {}) }).toString();
    return readToken(await fetch(url, { headers: { 'x-identity-header': env.IDENTITY_HEADER }, signal: AbortSignal.timeout(LOCAL_MS) }), 'The managed identity gave no token');
  }
  const query = new URLSearchParams({ resource, 'api-version': '2018-02-01', ...(clientId ? { client_id: clientId } : {}) });
  const response = await fetch(`http://169.254.169.254/metadata/identity/oauth2/token?${query.toString()}`, { headers: { metadata: 'true' }, signal: AbortSignal.timeout(LOCAL_MS) }).catch(() => null);
  if (!response) throw new Error('No Azure credential was found here: this machine has no managed identity.');
  return readToken(response, 'The managed identity gave no token');
}

export async function azureTokenFor(connection: AzureConnection, secret: string | null, scope: string, env: NodeJS.ProcessEnv = process.env): Promise<Token> {
  const hosts = AZURE_HOSTS[connection.cloud];
  if (connection.source === 'identity') return managed(hosts, scope, connection.clientId || undefined, env);
  const tenant = connection.tenantId ?? '';
  const clientId = connection.clientId ?? '';
  if (!secret) throw new Error('The stored Azure credential cannot be read. Was AUTH_SECRET changed?');
  if (!connection.certificate) return exchange(hosts, tenant, scope, { client_id: clientId, client_secret: secret });
  const audience = `${hosts.login}/${encodeURIComponent(tenant)}/oauth2/v2.0/token`;
  return exchange(hosts, tenant, scope, { client_id: clientId, client_assertion_type: ASSERTION, client_assertion: clientAssertion({ audience, clientId, certificate: connection.certificate, key: secret }) });
}

/** A token for the management API, or for another audience of Azure (`scope`), and the hosts of the cloud it belongs to. */
export async function azureAccess(credentialId: string | null | undefined, scope?: string): Promise<AzureAccess> {
  if (!credentialId) throw new Error('No Azure credential is attached.');
  const row = await prisma.credential.findUnique({ where: { id: credentialId } });
  if (!row) throw new Error('The Azure credential no longer exists.');
  if (row.kind !== 'azure-service-principal' && row.kind !== 'azure-identity') throw new Error('The attached credential is not for Azure.');
  const connection = azureConnectionSchema.parse((row.meta as { azure?: unknown } | null)?.azure);
  const hosts = AZURE_HOSTS[connection.cloud];
  const wanted = scope ?? `${hosts.management}/.default`;
  const key = `${credentialId} ${wanted}`;
  let found = tokens.get(key);
  if (!found || found.expiresAt < Date.now() + 2 * 60_000) {
    const running = asking.get(key) ?? azureTokenFor(connection, decryptSecret(row.secret), wanted).finally(() => asking.delete(key));
    asking.set(key, running);
    found = await running;
    tokens.set(key, found);
  }
  return { token: found.token, cloud: connection.cloud, hosts, subscription: connection.subscription ?? '' };
}

export function forgetAzureTokens(credentialId: string): void {
  for (const key of [...tokens.keys()]) if (key.startsWith(`${credentialId} `)) tokens.delete(key);
}
