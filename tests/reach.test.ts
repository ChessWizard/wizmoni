import { notFound, redirect } from 'next/navigation';
import { describe, expect, it } from 'vitest';
import { isFailure, reach } from '@/shared/lib/reach';

describe('reach', () => {
  it('hands on whatever the server said', async () => {
    expect(await reach(async () => ({ ok: 'form.saved' }))).toEqual({ ok: 'form.saved' });
    expect(await reach(async () => ({ error: 'env.error.nameTaken' }))).toEqual({ error: 'env.error.nameTaken' });
    expect(await reach(async () => undefined)).toBeUndefined();
  });

  it('turns an answer that never came into a failure a form can show', async () => {
    expect(await reach(async () => Promise.reject(new TypeError('Failed to fetch')))).toEqual({ error: 'answer.lost' });
    expect(await reach(async () => Promise.reject(new Error('An unexpected response was received from the server.')))).toEqual({ error: 'answer.lost' });
  });

  it('names the entry of the server log when the server broke', async () => {
    expect(await reach(async () => Promise.reject(Object.assign(new Error('hidden'), { digest: '2203947461' })))).toEqual({ error: 'answer.failed', detail: '2203947461' });
  });

  it('lets a redirect and a missing page through', async () => {
    await expect(reach(async () => redirect('/login'))).rejects.toThrow('NEXT_REDIRECT');
    await expect(reach(async () => notFound())).rejects.toThrow();
  });

  it('tells a failure from an answer that only looks like one', () => {
    expect(isFailure({ error: 'env.error.save' })).toBe(true);
    expect(isFailure({ error: null })).toBe(false);
    expect(isFailure({ ok: 'form.saved' })).toBe(false);
    expect(isFailure(null)).toBe(false);
  });
});
