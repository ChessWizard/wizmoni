import { randomUUID } from 'node:crypto';
import { grantableScopes } from '@/core/api/grants';
import { serverCall } from '@/core/sdk/calls';
import { reachApi } from '@/services/api/reach';
import { audit } from '@/services/audit/log';
import type { Tester } from './trial';
import { trialPageKey, trialServerKey } from './trial';

export interface RealCall {
  botId: string;
  method: string;
  path: string;
  body?: Record<string, unknown> | null;
}

export type Refusal = 'sdk.error.address' | 'sdk.error.scope' | 'sdk.error.noServer' | 'sdk.error.unreached';

/** Sends a call of the simulator to the real API, the way a server would. The answer comes back as it is, piece by piece when it is a stream. */
export async function realCall(tester: Tester, call: RealCall, { origin, signal }: { origin: string; signal: AbortSignal }): Promise<Response | { refused: Refusal }> {
  const known = serverCall(call.botId, call.method, call.path);
  if (!known) return { refused: 'sdk.error.address' };
  if (known.scope && !grantableScopes(tester.access).includes(known.scope)) return { refused: 'sdk.error.scope' };
  const address = await reachApi();
  if (!address) return { refused: 'sdk.error.noServer' };
  const key = await trialServerKey(tester, call.botId);
  const body = known.name === 'sessions.create' ? { ...call.body, publishableKey: (await trialPageKey(tester, call.botId, origin)).key } : call.body;
  if (!known.isRead) await audit('sdk.called', { bot: call.botId, method: call.method, path: known.path }, { userId: tester.id });
  try {
    return await fetch(`${address}${known.path}`, {
      method: call.method,
      headers: { authorization: `Bearer ${key}`, accept: 'application/json, text/event-stream', ...(body ? { 'content-type': 'application/json' } : {}), ...(known.once ? { 'idempotency-key': randomUUID() } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      redirect: 'error',
      cache: 'no-store',
      signal,
    });
  } catch (error) {
    if (signal.aborted) throw error;
    return { refused: 'sdk.error.unreached' };
  }
}
