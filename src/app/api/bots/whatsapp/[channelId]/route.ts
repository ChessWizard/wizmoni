import { after } from 'next/server';
import { MAX_WEBHOOK_BYTES, receiveWhatsApp, verifyWhatsApp } from '@/features/bots/whatsapp/webhook';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ channelId: string }> };

export async function GET(request: Request, { params }: Params) {
  const { channelId } = await params;
  const challenge = await verifyWhatsApp(channelId, new URL(request.url).searchParams);
  if (challenge === null) return new Response('forbidden', { status: 403 });
  return new Response(challenge, { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' } });
}

export async function POST(request: Request, { params }: Params) {
  const { channelId } = await params;
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (declared > MAX_WEBHOOK_BYTES) return new Response('too large', { status: 413 });
  const raw = Buffer.from(await request.arrayBuffer());
  if (raw.length > MAX_WEBHOOK_BYTES) return new Response('too large', { status: 413 });
  const received = await receiveWhatsApp(channelId, raw, { signature: request.headers.get('x-hub-signature-256'), authorization: request.headers.get('authorization') });
  if (received.work) after(received.work);
  return new Response(received.status === 200 ? 'ok' : 'denied', { status: received.status });
}
