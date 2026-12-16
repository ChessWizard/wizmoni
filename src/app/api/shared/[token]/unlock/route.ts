import { SHARE_PASSWORD_MAX, clientIp } from '@/core/dashboards/share';
import { resolveShare, shareUnlockHeader, unlockShare, viewerDenial } from '@/services/dashboards/share';

export const dynamic = 'force-dynamic';

const HEADERS = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };

function fail(error: string, status: number): Response {
  return Response.json({ error }, { status, headers: HEADERS });
}

function secure(request: Request): boolean {
  const forwarded = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
  return (forwarded ?? new URL(request.url).protocol.replace(':', '')) === 'https';
}

export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const resolved = await resolveShare(token);
  if (!resolved) return fail('dashboards.share.denied.off', 404);
  const { share } = resolved;
  const denied = await viewerDenial(share, request.headers, { ignorePassword: true });
  if (denied) return fail(`dashboards.share.denied.${denied}`, denied === 'off' ? 404 : 403);
  const body = (await request.json().catch(() => null)) as { password?: unknown } | null;
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!password || password.length > SHARE_PASSWORD_MAX) return fail('dashboards.share.unlock.wrong', 401);
  const result = await unlockShare(share, password, clientIp(request.headers));
  if (result === 'tooMany') return fail('dashboards.share.unlock.tooMany', 429);
  if (result === 'wrong') return fail('dashboards.share.unlock.wrong', 401);
  const headers = new Headers(HEADERS);
  if (share.passwordHash) headers.append('Set-Cookie', shareUnlockHeader(share, secure(request)));
  return Response.json({ ok: true }, { headers });
}
