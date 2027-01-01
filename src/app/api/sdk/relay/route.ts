import { z } from 'zod';
import { apiFeature } from '@/services/auth/guard';
import { realCall } from '@/services/sdk/relay';
import { consoleOrigin } from '@/services/sdk/origin';

export const dynamic = 'force-dynamic';

const callSchema = z.object({ bot: z.string().min(1).max(64), method: z.enum(['GET', 'POST', 'PATCH', 'DELETE']), path: z.string().min(1).max(4_000), body: z.record(z.string(), z.unknown()).nullable().default(null) });

const refused = (status: number, error: string) => Response.json({ refused: error }, { status, headers: { 'x-wizmoni-refused': '1', 'cache-control': 'no-store' } });

/** Carries a call of the SDK simulator to the real API with a key of its own, which never reaches the browser. */
export async function POST(request: Request) {
  const user = await apiFeature(['sdk.live', 'bots.try.live']);
  if (!user) return refused(403, 'sdk.error.forbidden');
  const parsed = callSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return refused(400, 'sdk.error.address');
  const origin = consoleOrigin(request.headers);
  if (!origin) return refused(400, 'sdk.error.origin');
  const { bot, ...call } = parsed.data;
  const answer = await realCall(user, { botId: bot, ...call }, { origin, signal: request.signal });
  if ('refused' in answer) return refused(answer.refused === 'sdk.error.scope' ? 403 : answer.refused === 'sdk.error.address' ? 400 : 502, answer.refused);
  const headers = new Headers({ 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no', 'x-content-type-options': 'nosniff' });
  for (const name of ['content-type', 'retry-after', 'x-request-id']) {
    const value = answer.headers.get(name);
    if (value) headers.set(name, value);
  }
  return new Response(answer.body, { status: answer.status, headers });
}
