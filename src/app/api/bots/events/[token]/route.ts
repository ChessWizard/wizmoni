import { after } from 'next/server';
import { describeError } from '@/core/format/errors';
import { resumeRun } from '@/features/bots/whatsapp/flows';
import { readLink } from '@/services/bots/flow-tokens';
import { runById } from '@/services/bots/flows';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ token: string }> };

const MAX_EVENT_BYTES = 64 * 1024;

export async function POST(request: Request, { params }: Params) {
  const { token } = await params;
  const link = readLink(token, 'event');
  if (!link) return Response.json({ ok: false, reason: 'unknown_link' }, { status: 404 });
  if (Number(request.headers.get('content-length') ?? '0') > MAX_EVENT_BYTES) return Response.json({ ok: false, reason: 'too_large' }, { status: 413 });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > MAX_EVENT_BYTES) return Response.json({ ok: false, reason: 'too_large' }, { status: 413 });
  let data: unknown = {};
  if (raw.trim()) {
    try {
      data = JSON.parse(raw);
    } catch {
      return Response.json({ ok: false, reason: 'invalid_json' }, { status: 400 });
    }
  }
  const run = await runById(link.run);
  if (run?.run.status === 'active' && run.run.state.waiting?.for === 'event') {
    after(async () => {
      await resumeRun(link.run, { type: 'event', data }).catch((error: unknown) => console.error(`[wizmoni] bot flow event: ${describeError(error)}`));
    });
    return Response.json({ ok: true }, { status: 202 });
  }
  const resumed = await resumeRun(link.run, { type: 'event', data });
  if (!resumed) return Response.json({ ok: false, reason: 'unknown_link' }, { status: 404 });
  return resumed.outcome === 'handled' ? Response.json({ ok: true }) : Response.json({ ok: false, reason: 'not_waiting' }, { status: 409 });
}
