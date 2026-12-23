import { after } from 'next/server';
import { describeError } from '@/core/format/errors';
import { goneHtml, htmlResponse, localeOf } from '@/features/bots/whatsapp/flow-pages';
import { linkTarget, resumeRun } from '@/features/bots/whatsapp/flows';
import { readLink } from '@/services/bots/flow-tokens';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ token: string }> };

const PREVIEWS = /bot\b|crawl|spider|preview|facebookexternalhit|whatsapp\//i;

async function redirectTo(request: Request, { params }: Params, count: boolean): Promise<Response> {
  const { token } = await params;
  const link = readLink(token, 'open');
  const target = link ? await linkTarget(link) : null;
  if (!link || !target) return htmlResponse(goneHtml(localeOf(request)), 404);
  if (count && !PREVIEWS.test(request.headers.get('user-agent') ?? ''))
    after(async () => {
      await resumeRun(link.run, { type: 'open', step: link.step }).catch((error: unknown) => console.error(`[wizmoni] bot flow link: ${describeError(error)}`));
    });
  return new Response(null, { status: 302, headers: { location: target, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex, nofollow' } });
}

export async function GET(request: Request, context: Params) {
  return redirectTo(request, context, true);
}

export async function HEAD(request: Request, context: Params) {
  return redirectTo(request, context, false);
}
