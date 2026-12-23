import { after } from 'next/server';
import { describeError } from '@/core/format/errors';
import { goneHtml, htmlResponse, localeOf, verifyHtml, verifyPage } from '@/features/bots/whatsapp/flow-pages';
import { resumeRun } from '@/features/bots/whatsapp/flows';
import { readLink } from '@/services/bots/flow-tokens';
import { sameToken } from '@/services/whatsapp/api';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ token: string }> };

const MAX_FORM_BYTES = 4 * 1024;

export async function GET(request: Request, { params }: Params) {
  const link = readLink((await params).token, 'verify');
  const page = link ? await verifyPage(link) : null;
  return page ? htmlResponse(verifyHtml(page)) : htmlResponse(goneHtml(localeOf(request)), 404);
}

export async function POST(request: Request, { params }: Params) {
  const link = readLink((await params).token, 'verify');
  const page = link ? await verifyPage(link) : null;
  if (!link || !page) return htmlResponse(goneHtml(localeOf(request)), 404);
  const raw = await request.text();
  const code = (raw.length <= MAX_FORM_BYTES ? (new URLSearchParams(raw).get('code') ?? '') : '').replace(/\s/g, '');
  if (page.state === 'closed' || !/^\d{1,8}$/.test(code)) return htmlResponse(verifyHtml(page));
  if (sameToken(page.code, code)) {
    after(async () => {
      await resumeRun(link.run, { type: 'verify', code }).catch((error: unknown) => console.error(`[wizmoni] bot flow verification: ${describeError(error)}`));
    });
    return htmlResponse(verifyHtml({ ...page, state: 'done' }));
  }
  const resumed = await resumeRun(link.run, { type: 'verify', code });
  if (resumed?.outcome === 'wrong') return htmlResponse(verifyHtml({ ...page, state: 'wrong', left: Math.max(0, page.left - 1) }));
  return htmlResponse(verifyHtml({ ...page, state: 'closed' }));
}
