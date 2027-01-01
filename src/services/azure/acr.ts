import type { ImageLogin } from '@/services/aws/ecr';
import { azureAccess } from './auth';

const SCOPE = 'https://containerregistry.azure.net/.default';
const TOKEN_USER = '00000000-0000-0000-0000-000000000000';

interface Claims {
  exp?: unknown;
  permissions?: { actions?: unknown; Actions?: unknown };
}

function claimsOf(token: string): Claims {
  try {
    return JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as Claims;
  } catch {
    return {};
  }
}

function reasonOf(status: number, text: string): string {
  try {
    const { errors } = JSON.parse(text) as { errors?: { code?: string; message?: string }[] };
    const first = errors?.[0];
    if (first?.message || first?.code) return [first.code, first.message].filter(Boolean).join(': ');
  } catch {
    return `answered ${status}`;
  }
  return `answered ${status}`;
}

/** A login for a registry with the rights of the connection, and whether these go further than reading, as far as the registry says so. */
export async function acrLogin(credentialId: string | null, host: string): Promise<(ImageLogin & { writes: boolean }) | null> {
  const { token } = await azureAccess(credentialId, SCOPE);
  const response = await fetch(`https://${host}/oauth2/exchange`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'access_token', service: host, access_token: token }),
    redirect: 'manual',
    signal: AbortSignal.timeout(20_000),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`The registry refused the sign-in: ${reasonOf(response.status, text)}`);
  const { refresh_token: password } = JSON.parse(text) as { refresh_token?: string };
  if (!password) return null;
  const { exp, permissions } = claimsOf(password);
  const actions = [permissions?.actions ?? permissions?.Actions ?? []].flat();
  return { username: TOKEN_USER, password, expiresAt: typeof exp === 'number' ? new Date(exp * 1000).toISOString() : null, writes: actions.some((action) => !/(?:^|\/)read$/i.test(String(action))) };
}
