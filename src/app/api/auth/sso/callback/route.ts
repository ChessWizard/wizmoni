import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { audit } from '@/services/audit/log';
import { finishSso, loginUrl, returnUrl, SSO_COOKIE, SsoError } from '@/services/auth/sso';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const url = new URL(request.url);
  const origin = url.origin;
  const jar = await cookies();
  const cookie = jar.get(SSO_COOKIE)?.value;
  jar.delete(SSO_COOKIE);
  try {
    const { next } = await finishSso({ code: url.searchParams.get('code'), state: url.searchParams.get('state'), error: url.searchParams.get('error'), cookie, origin, userAgent: request.headers.get('user-agent') ?? undefined });
    return NextResponse.redirect(returnUrl(origin, next), 302);
  } catch (error) {
    const key = error instanceof SsoError ? error.key : 'sso.error.provider';
    await audit('auth.sso_failed', { reason: key });
    return NextResponse.redirect(loginUrl(origin, key), 302);
  }
}
