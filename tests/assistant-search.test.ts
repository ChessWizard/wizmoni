import { describe, expect, it } from 'vitest';
import { highlightParts, searchWords } from '@/features/assistant/highlight';
import { conversationScope, searchTerms, snippetOf } from '@/services/assistant/conversations';

describe('assistant conversation search', () => {
  it('splits a query into at most five distinct words', () => {
    expect(searchTerms('  Latency   latency deploy  ')).toEqual(['Latency', 'deploy']);
    expect(searchTerms('a b c d e f g')).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(searchTerms(null)).toEqual([]);
    expect(searchWords('orders-api  p95 P95')).toEqual(['orders-api', 'p95']);
  });

  it('marks every word wherever it appears, whatever its case, and keeps the text whole', () => {
    const parts = highlightParts('The Orders-API p95 rose; orders-api recovered (p95.5%)', ['orders-api', 'p95.5%']);
    expect(parts.filter((part) => part.hit).map((part) => part.text)).toEqual(['Orders-API', 'orders-api', 'p95.5%']);
    expect(parts.map((part) => part.text).join('')).toBe('The Orders-API p95 rose; orders-api recovered (p95.5%)');
    expect(highlightParts('nothing here', [])).toEqual([{ text: 'nothing here', hit: false }]);
    expect(highlightParts('a+b', ['+'])).toEqual([
      { text: 'a', hit: false },
      { text: '+', hit: true },
      { text: 'b', hit: false },
    ]);
  });

  it('shapes a snippet with an ellipsis on each cut side', () => {
    expect(snippetOf('middle\n of   it', 20, 100)).toBe('…middle of it…');
    expect(snippetOf('start of it', 1, 11)).toBe('start of it');
    expect(snippetOf('the end', 5, 11)).toBe('…the end');
  });

  it('names what a conversation is about', () => {
    const names = new Map([['r1', 'orders-api']]);
    expect(conversationScope({ resourceId: 'r1', findingId: null, subject: null }, names)).toBe('orders-api');
    expect(conversationScope({ resourceId: null, findingId: 'f1', subject: null }, names)).toBe('finding');
    expect(conversationScope({ resourceId: null, findingId: null, subject: null }, names)).toBeNull();
  });
});
