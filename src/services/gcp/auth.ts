import { createSign } from 'node:crypto';
import { prisma } from '@/services/db/client';
import { decryptJson } from '@/services/auth/crypto';

/**
 * Access tokens for Google Cloud APIs, from one of three sources:
 * - a service account key (JSON) stored encrypted,
 * - an `application_default_credentials.json` (a user's `gcloud auth application-default login`),
 * - the metadata server, when wizmoni itself runs on GCE, GKE or Cloud Run.
 * No Google client library: a signed JWT or a refresh token exchanged over HTTPS.
 */
export const GCP_CREDENTIAL_KINDS = ['gcp-service-account', 'gcp-adc', 'gcp-metadata'] as const;
export type GcpCredentialKind = (typeof GCP_CREDENTIAL_KINDS)[number];

const SCOPE = 'https://www.googleapis.com/auth/cloud-platform';
const TOKEN_URI = 'https://oauth2.googleapis.com/token';

interface ServiceAccountKey {
  type?: string;
  client_email: string;
  private_key: string;
  token_uri?: string;
  project_id?: string;
}

interface AuthorizedUser {
  type: 'authorized_user';
  client_id: string;
  client_secret: string;
  refresh_token: string;
  quota_project_id?: string;
}

export interface GcpAuth {
  token: string;
  /** Sent as x-goog-user-project for user credentials, which have no project of their own. */
  quotaProject: string | null;
}

const tokens = new Map<string, { auth: GcpAuth; expiresAt: number }>();

function base64url(value: string | Buffer): string {
  return Buffer.from(value).toString('base64url');
}

async function exchange(body: URLSearchParams): Promise<{ access_token: string; expires_in: number }> {
  const response = await fetch(TOKEN_URI, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok || typeof json.access_token !== 'string') {
    throw new Error(`token exchange failed: ${String(json.error_description ?? json.error ?? response.status)}`);
  }
  return { access_token: json.access_token, expires_in: Number(json.expires_in ?? 3600) };
}

async function serviceAccountToken(key: ServiceAccountKey): Promise<{ access_token: string; expires_in: number }> {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64url(
    JSON.stringify({ iss: key.client_email, scope: SCOPE, aud: key.token_uri ?? TOKEN_URI, iat: now, exp: now + 3600 }),
  );
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${claims}`);
  const signature = signer.sign(key.private_key).toString('base64url');
  return exchange(
    new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${header}.${claims}.${signature}`,
    }),
  );
}

async function metadataToken(): Promise<{ access_token: string; expires_in: number }> {
  const response = await fetch(
    'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
    { headers: { 'Metadata-Flavor': 'Google' }, signal: AbortSignal.timeout(5_000) },
  );
  if (!response.ok) throw new Error(`metadata server answered ${response.status}`);
  return (await response.json()) as { access_token: string; expires_in: number };
}

export async function gcpAuth(credentialId: string | null | undefined): Promise<GcpAuth> {
  if (!credentialId) throw new Error('No Google Cloud credential is attached.');
  const cached = tokens.get(credentialId);
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.auth;

  const credential = await prisma.credential.findUnique({ where: { id: credentialId } });
  if (!credential) throw new Error('The Google Cloud credential no longer exists.');

  let result: { access_token: string; expires_in: number };
  let quotaProject: string | null = null;
  if (credential.kind === 'gcp-metadata') {
    result = await metadataToken();
  } else {
    const secret = decryptJson<ServiceAccountKey | AuthorizedUser>(credential.secret);
    if (!secret) throw new Error('The stored credential cannot be read. Was AUTH_SECRET changed?');
    if (secret.type === 'authorized_user') {
      const user = secret as AuthorizedUser;
      result = await exchange(
        new URLSearchParams({
          grant_type: 'refresh_token',
          client_id: user.client_id,
          client_secret: user.client_secret,
          refresh_token: user.refresh_token,
        }),
      );
      const meta = (credential.meta ?? {}) as { quotaProject?: string };
      quotaProject = user.quota_project_id ?? meta.quotaProject ?? null;
    } else {
      result = await serviceAccountToken(secret as ServiceAccountKey);
    }
  }

  const auth: GcpAuth = { token: result.access_token, quotaProject };
  tokens.set(credentialId, { auth, expiresAt: Date.now() + result.expires_in * 1000 });
  return auth;
}

export function forgetGcpToken(credentialId: string): void {
  tokens.delete(credentialId);
}

export class GcpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'GcpError';
  }
}

/** A JSON call to a Google API with the credential's token. */
export async function gcpFetch<T>(
  credentialId: string | null | undefined,
  url: string,
  init: { method?: string; body?: unknown; quotaProject?: string; timeoutMs?: number } = {},
): Promise<T> {
  const auth = await gcpAuth(credentialId);
  const headers: Record<string, string> = { authorization: `Bearer ${auth.token}` };
  const quota = auth.quotaProject ?? (auth.quotaProject === null && init.quotaProject ? init.quotaProject : null);
  if (quota) headers['x-goog-user-project'] = quota;
  if (init.body !== undefined) headers['content-type'] = 'application/json';
  const response = await fetch(url, {
    method: init.method ?? 'GET',
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(init.timeoutMs ?? 20_000),
  });
  const text = await response.text();
  const json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  if (!response.ok) {
    const error = (json.error ?? {}) as { message?: string };
    throw new GcpError(response.status, error.message ?? `${response.status} ${response.statusText}`);
  }
  return json as T;
}

/** Validate a pasted key file and pull out what can be shown. */
export function describeKeyFile(text: string): { kind: 'gcp-service-account' | 'gcp-adc'; label: string; project: string | null } {
  const parsed = JSON.parse(text) as Partial<ServiceAccountKey & AuthorizedUser>;
  if (parsed.type === 'authorized_user' && parsed.refresh_token && parsed.client_id) {
    return { kind: 'gcp-adc', label: 'authorized_user', project: parsed.quota_project_id ?? null };
  }
  if (parsed.client_email && parsed.private_key) {
    return { kind: 'gcp-service-account', label: parsed.client_email, project: parsed.project_id ?? null };
  }
  throw new Error('Not a service account key or an application default credentials file.');
}
