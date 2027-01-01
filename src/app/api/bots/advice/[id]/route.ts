import type { AdviceMode } from '@/core/bots/advice';
import { ADVICE_MODES } from '@/core/bots/advice';
import { flowFormSchema } from '@/core/botflow/model';
import { textProblem } from '@/core/claude/text';
import { describeError } from '@/core/format/errors';
import { apiFeature } from '@/services/auth/guard';
import { adviceStream, ownAdvice } from '@/services/bots/advisor';
import { isReplying, stopReply } from '@/services/claude/running';
import { fileIds } from '@/services/files/store';
import { getLocale } from '@/services/panel/locale';

export const dynamic = 'force-dynamic';

const HEARTBEAT_MS = 15_000;

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await apiFeature('bots.claude');
  if (!user) return new Response('unauthorized', { status: 401 });
  if (!(await ownAdvice(id, user.id))) return new Response('bots.advisor.error.missing', { status: 404 });
  const body = (await request.json().catch(() => ({}))) as { message?: unknown; files?: unknown; mode?: unknown; flow?: unknown };
  const question = typeof body.message === 'string' ? body.message.trim() : '';
  const files = fileIds(body.files);
  if (!question && !files.length) return new Response('bots.advisor.error.empty', { status: 400 });
  const long = textProblem(question);
  if (long) return new Response(long, { status: 413 });
  if (isReplying(id)) return new Response('assistant.error.busy', { status: 409 });
  const mode: AdviceMode = (ADVICE_MODES as readonly unknown[]).includes(body.mode) ? (body.mode as AdviceMode) : 'act';
  const flow = flowFormSchema.safeParse(body.flow);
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
      beat = setInterval(() => send(': ping\n\n'), HEARTBEAT_MS);
      try {
        for await (const chunk of adviceStream({ id, question, user, files, mode, open: flow.success ? flow.data : null, locale })) send(`event: ${chunk.kind}\ndata: ${JSON.stringify(chunk)}\n\n`);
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
  const user = await apiFeature('bots.claude');
  if (!user) return new Response('unauthorized', { status: 401 });
  if (!(await ownAdvice(id, user.id))) return new Response('bots.advisor.error.missing', { status: 404 });
  return Response.json({ ok: stopReply(id) });
}
