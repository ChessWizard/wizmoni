import { after } from 'next/server';
import { MAX_MEET_WEBHOOK_BYTES, receiveMeet } from '@/features/bots/meet/webhook';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ channelId: string }> };

export async function POST(request: Request, { params }: Params) {
  const { channelId } = await params;
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (declared > MAX_MEET_WEBHOOK_BYTES) return new Response('too large', { status: 413 });
  const raw = Buffer.from(await request.arrayBuffer());
  if (raw.length > MAX_MEET_WEBHOOK_BYTES) return new Response('too large', { status: 413 });
  const received = await receiveMeet(channelId, raw, request.headers);
  if (received.work) after(received.work);
  return new Response(received.status === 200 ? 'ok' : 'denied', { status: received.status });
}
