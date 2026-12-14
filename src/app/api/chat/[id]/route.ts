import { apiUser } from '@/services/auth/guard';
import { replyStream } from '@/services/claude/chat';
import { describeError } from '@/core/format/errors';

export const dynamic = 'force-dynamic';

/** One assistant turn, streamed back as server-sent events. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await apiUser('operate', { chat: id });
  if (!user) return new Response('unauthorized', { status: 401 });
  const body = (await request.json().catch(() => ({}))) as { message?: string };
  const message = body.message?.trim();
  if (!message) return new Response('message is required', { status: 400 });

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const chunk of replyStream(id, message.slice(0, 8000), user.id)) {
          controller.enqueue(encoder.encode(`event: ${chunk.kind}\ndata: ${JSON.stringify(chunk)}\n\n`));
        }
      } catch (error) {
        const failure = { kind: 'error', message: describeError(error) };
        controller.enqueue(encoder.encode(`event: error\ndata: ${JSON.stringify(failure)}\n\n`));
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, {
    headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive' },
  });
}
