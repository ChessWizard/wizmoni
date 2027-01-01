import { describe, expect, it, vi } from 'vitest';
import { EXACT_TO, aboutAmount, plannedRows, sumOf } from '@/core/bots/amounts';
import { createTables, hasTextIndex, searchConversations } from '@/core/bots/stores/clickhouse';
import type { Mark } from '@/core/bots/stores/model';
import { newestFirst } from '@/core/bots/stores/newest';

const LIST: Mark[] = Array.from({ length: 1_000 }, (_, index) => ({ at: 1_000_000 - index, id: String(index).padStart(4, '0') }));
const place = (mark: Mark | null) => (mark ? LIST.findIndex((item) => item.id === mark.id) : -1);

function searching(hits: (index: number) => boolean) {
  const edge = vi.fn(async (after: Mark | null, count: number) => LIST[place(after) + count] ?? null);
  const find = vi.fn(async (after: Mark | null, down: Mark | null, take: number) => LIST.slice(place(after) + 1, down ? place(down) + 1 : undefined).filter((mark) => hits(place(mark))).slice(0, take));
  return { edge, find, search: (after: Mark | null, take: number) => newestFirst({ after, take, steps: [50, 200], edge, find }) };
}

describe('a search in a very long list', () => {
  it('stops at the latest conversations when they fill the page', async () => {
    const { find, search } = searching(() => true);
    expect(await search(null, 20)).toEqual(LIST.slice(0, 20));
    expect(find).toHaveBeenCalledTimes(1);
  });

  it('goes further down for a rare word and gives every hit once and in order', async () => {
    const { search } = searching((index) => index % 49 === 0);
    const expected = LIST.filter((_, index) => index % 49 === 0);
    expect(await search(null, 100)).toEqual(expected);
    const pages: Mark[] = [];
    for (let after: Mark | null = null; ; after = pages[pages.length - 1]) {
      const page = await search(after, 4);
      pages.push(...page);
      if (page.length < 4) break;
    }
    expect(pages).toEqual(expected);
  });

  it('does not read past the end of a short list', async () => {
    const { find, search } = searching(() => false);
    expect(await search(LIST[990], 20)).toEqual([]);
    expect(find).toHaveBeenCalledTimes(1);
  });
});

describe('numbers of a very long list', () => {
  it('reads what the planner expects in both shapes', () => {
    const plan = [{ Plan: { 'Plan Rows': 2_712_345 } }];
    expect(plannedRows([{ 'QUERY PLAN': plan }])).toBe(2_712_345);
    expect(plannedRows([{ 'QUERY PLAN': JSON.stringify(plan) }])).toBe(2_712_345);
    expect(plannedRows([])).toBe(0);
  });

  it('rounds an estimate and never says less than was counted', () => {
    expect(aboutAmount(2_712_345)).toEqual({ count: 2_710_000, about: true });
    expect(aboutAmount(12)).toEqual({ count: EXACT_TO, about: true });
    expect(sumOf([{ count: 3, about: false }, { count: 4, about: true }])).toEqual({ count: 7, about: true });
    expect(sumOf([])).toEqual({ count: 0, about: false });
  });
});

describe('the search index of ClickHouse', () => {
  it('is the text index from 26.2 on', () => {
    expect(['26.8.1.1', '26.2.0.1', '27.1', '26.1.9', '25.12.1', ''].map(hasTextIndex)).toEqual([true, true, true, false, false, false]);
    expect(createTables('talks', '26.8.1').join('\n')).toContain('text(tokenizer = ngrams(3)');
    expect(createTables('talks', '25.8.1').join('\n')).toContain('ngrambf_v1');
  });

  it('is asked only for words it can answer, and always checked against the text', () => {
    const sql = (query: string, textIndex: boolean) => searchConversations('talks', 'bot', { query, contacts: [], channel: null } as never, { after: null, down: null, take: 20, textIndex });
    expect(sql("it's", true)).toContain('hasAllTokens');
    expect(sql("it's", true)).toContain('LIKE');
    expect(sql("it's", true)).not.toContain("'it's'");
    expect(sql('ab', true)).not.toContain('hasAllTokens');
    expect(sql('order', false)).not.toContain('hasAllTokens');
  });
});
