import { NextResponse } from 'next/server';
import { beginSso, loginUrl, SSO_COOKIE, SsoError } from '@/services/auth/sso';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const requested = new URL(request.url);
  const origin = requested.origin;
  try {
    const { url, flow } = await beginSso(origin, Date.now(), requested.searchParams.get('next'));
    const response = NextResponse.redirect(url, 302);
    response.cookies.set(SSO_COOKIE, flow, { httpOnly: true, sameSite: 'lax', secure: process.env.WIZMONI_SECURE_COOKIES === 'true', path: '/', maxAge: 600 });
    return response;
  } catch (error) {
    return NextResponse.redirect(loginUrl(origin, error instanceof SsoError ? error.key : 'sso.error.provider'), 302);
  }
}
