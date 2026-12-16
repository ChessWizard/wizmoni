import { describe, expect, it, vi } from 'vitest';
import { awaitDeferred, deferredCount, isPending, settleOrDefer } from '@/services/claude/deferred';

vi.mock('@/features/assistant/deferred-actions', () => ({ awaitDeferredAction: vi.fn() }));

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('long Claude work answered in short rounds', () => {
  it('answers in the same request when the work finishes in time', async () => {
    const before = deferredCount();
    expect(await settleOrDefer('u1', async () => ({ ok: true }), 200)).toEqual({ ok: true });
    expect(deferredCount()).toBe(before);
  });

  it('hands back a key for slow work and gives the result only to the user who started it', async () => {
    const first = await settleOrDefer('u1', async () => {
      await sleep(120);
      return { plan: 'board' };
    }, 20);
    expect(isPending(first)).toBe(true);
    const key = (first as { pending: string }).pending;
    expect(await awaitDeferred('u2', key, 10)).toEqual({ error: 'claude.deferred.lost' });
    expect(await awaitDeferred('u1', key, 10)).toEqual({ pending: key });
    expect(await awaitDeferred('u1', key, 500)).toEqual({ plan: 'board' });
    expect(await awaitDeferred('u1', key, 10)).toEqual({ error: 'claude.deferred.lost' });
  });

  it('turns a failure into an error result', async () => {
    expect(await settleOrDefer('u1', async () => Promise.reject(new Error('Claude is overloaded')), 200)).toEqual({ error: 'Claude is overloaded' });
  });

  it('keeps asking from the browser until the answer arrives', async () => {
    const { settled } = await import('@/features/assistant/deferred');
    const answers: unknown[] = [{ pending: 'k' }, { ok: true, analysisId: 'a1' }];
    const wait = vi.fn(async () => answers.shift());
    expect(await settled<{ ok: true; analysisId: string }>({ pending: 'k' }, wait)).toEqual({ ok: true, analysisId: 'a1' });
    expect(wait).toHaveBeenCalledTimes(2);
    expect(await settled({ error: 'dashboards.plan.error.prompt' }, wait)).toEqual({ error: 'dashboards.plan.error.prompt' });
    expect(wait).toHaveBeenCalledTimes(2);
  });
});
