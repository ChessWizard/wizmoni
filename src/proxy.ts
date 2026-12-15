import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { RETURN_PATH_HEADER, returnPathOf } from '@/core/auth/return-path';
import { hostOf } from '@/core/status/design';
import { SHARE_DOMAIN_HEADER } from '@/core/dashboards/share';
import { STATUS_DOMAIN_HEADER } from '@/core/status/model';
import type { ShareDomainRoute } from '@/services/dashboards/domains';
import { shareDomains } from '@/services/dashboards/domains';
import type { DomainRoute } from '@/services/status/domains';
import { DOMAIN_TOKEN_PATH, statusDomains } from '@/services/status/domains';

const LOCAL_HOST = /^(?:localhost|[\d.]+|\[[\da-f:]+\])$/;

function statusTarget(path: string, slug: string): string | null {
  if (path === '/' || path === '') return `/status/${slug}`;
  if (path === '/feed' || path === '/feed.xml') return `/api/status/${slug}/feed`;
  if (path === '/status.json') return `/api/status/${slug}`;
  return null;
}

function onStatusDomain(request: NextRequest, host: string, route: DomainRoute): NextResponse {
  const path = request.nextUrl.pathname;
  if (path === DOMAIN_TOKEN_PATH)
    return new NextResponse(route.token, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
  const target = statusTarget(path, route.slug);
  if (!target) return new NextResponse('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Robots-Tag': 'noindex' } });
  const url = request.nextUrl.clone();
  url.pathname = target;
  url.search = '';
  const headers = new Headers(request.headers);
  headers.set(STATUS_DOMAIN_HEADER, host);
  headers.delete(RETURN_PATH_HEADER);
  return NextResponse.rewrite(url, { request: { headers } });
}

function onShareDomain(request: NextRequest, host: string, route: ShareDomainRoute): NextResponse {
  const path = request.nextUrl.pathname;
  if (path === DOMAIN_TOKEN_PATH)
    return new NextResponse(route.token, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
  if (path !== '/' && path !== '') return new NextResponse('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Robots-Tag': 'noindex' } });
  const url = request.nextUrl.clone();
  url.pathname = `/d/${route.share}`;
  const headers = new Headers(request.headers);
  headers.set(SHARE_DOMAIN_HEADER, host);
  headers.delete(STATUS_DOMAIN_HEADER);
  headers.delete(RETURN_PATH_HEADER);
  return NextResponse.rewrite(url, { request: { headers } });
}

export async function proxy(request: NextRequest) {
  const host = hostOf(request.headers.get('x-forwarded-host')) ?? hostOf(request.headers.get('host')) ?? hostOf(request.nextUrl.host);
  if (host && !LOCAL_HOST.test(host)) {
    const route = (await statusDomains()).get(host);
    if (route) return onStatusDomain(request, host, route);
    const shared = (await shareDomains()).get(host);
    if (shared) return onShareDomain(request, host, shared);
  }
  const headers = new Headers(request.headers);
  headers.delete(STATUS_DOMAIN_HEADER);
  headers.delete(SHARE_DOMAIN_HEADER);
  const path = returnPathOf(request.nextUrl);
  if (path) headers.set(RETURN_PATH_HEADER, path);
  else headers.delete(RETURN_PATH_HEADER);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ['/((?!api/|_next/|icons/|favicon|sw\\.js|offline\\.html|manifest\\.webmanifest|robots\\.txt).*)'],
};
