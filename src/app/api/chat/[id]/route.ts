import { textProblem } from '@/core/claude/text';
import { apiFeature } from '@/services/auth/guard';
import { replyStream } from '@/services/claude/chat';
import { isReplying, stopReply } from '@/services/claude/running';
import { fileIds } from '@/services/files/store';
import { getLocale } from '@/services/panel/locale';
import { describeError } from '@/core/format/errors';

export const dynamic = 'force-dynamic';

const CHAT_HEARTBEAT_MS = 15_000;

/** One assistant turn, streamed back as server-sent events. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await apiFeature('assistant.chat', { chat: id });
  if (!user) return new Response('unauthorized', { status: 401 });
  const body = (await request.json().catch(() => ({}))) as { message?: unknown; files?: unknown };
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  const files = fileIds(body.files);
  if (!message && !files.length) return new Response('message is required', { status: 400 });
  const long = textProblem(message);
  if (long) return new Response(long, { status: 413 });
  if (files.length && !(await apiFeature('assistant.chat.files', { chat: id }))) return new Response('files.error.forbidden', { status: 403 });
  if (isReplying(id)) return new Response('assistant.error.busy', { status: 409 });

  const locale = await getLocale();
  const encoder = new TextEncoder();
  let beat: ReturnType<typeof setInterval> | null = null;
  let gone = false;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (text: string) => {
        if (gone) return;
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          gone = true;
          if (beat) clearInterval(beat);
        }
      };
      send(': ping\n\n');
      beat = setInterval(() => send(': ping\n\n'), CHAT_HEARTBEAT_MS);
      try {
        for await (const chunk of replyStream(id, message, user.id, files, locale)) send(`event: ${chunk.kind}\ndata: ${JSON.stringify(chunk)}\n\n`);
      } catch (error) {
        send(`event: error\ndata: ${JSON.stringify({ kind: 'error', message: describeError(error) })}\n\n`);
      } finally {
        if (beat) clearInterval(beat);
        if (!gone) controller.close();
      }
    },
    cancel() {
      gone = true;
      if (beat) clearInterval(beat);
    },
  });
  return new Response(stream, {
    headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' },
  });
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await apiFeature('assistant.chat', { chat: id });
  if (!user) return new Response('unauthorized', { status: 401 });
  return Response.json({ ok: stopReply(id) });
}
