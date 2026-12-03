import { describe, expect, it } from 'vitest';
import { draftFromQuery, draftHref } from '@/features/assistant/draft';

/**
 * Opening a conversation writes nothing: the address carries what it is about until the
 * first question creates it. "Ask Claude" on a finding or resource asks for the last
 * conversation about it (`ask`); "New conversation" always starts one (`new`).
 */
describe('draft conversations', () => {
  it('round-trips what a conversation is about through its address', () => {
    const href = draftHref('shop', { resourceId: 'r1', findingId: 'f1', title: 'Redis yavaş yanıt veriyor', ask: true });
    const query = Object.fromEntries(new URL(href, 'http://x').searchParams);
    expect(href.startsWith('/p/shop/assistant?')).toBe(true);
    expect(draftFromQuery(query, 'api')).toEqual({ ask: true, engine: 'api', resourceId: 'r1', findingId: 'f1', title: 'Redis yavaş yanıt veriyor' });
  });

  it('starts a plain new conversation with the chosen engine and no title yet', () => {
    const query = Object.fromEntries(new URL(draftHref('shop', { engine: 'agent' }), 'http://x').searchParams);
    expect(draftFromQuery(query, 'api')).toEqual({ ask: false, engine: 'agent', resourceId: null, findingId: null, title: '…' });
  });

  it('opens no draft for a stored conversation, and ignores an unknown engine', () => {
    expect(draftFromQuery({ s: 'abc' }, 'api')).toBeNull();
    expect(draftFromQuery({ new: '1', engine: 'gpt' }, 'claude-code')?.engine).toBe('claude-code');
  });

  it('keeps titles short', () => {
    expect(draftFromQuery({ ask: '1', title: 'x'.repeat(500) }, 'api')?.title).toHaveLength(120);
  });
});
