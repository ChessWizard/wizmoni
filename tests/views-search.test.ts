import { describe, expect, it } from 'vitest';
import { loginPathFor, returnPathOf, safeReturnPath } from '@/core/auth/return-path';
import type { SearchHit } from '@/core/search/rank';
import { fold, incidentNumberOf, matchScore, queryTokens, rankHits } from '@/core/search/rank';
import { normalizeSearch, samePage, sameView, viewHref, viewInputSchema, viewOf, viewSection } from '@/core/views/model';

function hit(partial: Partial<SearchHit> & Pick<SearchHit, 'id' | 'kind' | 'score'>): SearchHit {
  return { title: partial.id, detail: null, href: `/x/${partial.id}`, projectId: 'p1', projectName: 'One', severity: null, ...partial };
}

describe('saved views', () => {
  it('capture a project page with its filters in a stable order', () => {
    expect(viewOf('/p/gw/insights', '?tab=analyses&kind=&b=2&a=1', 'gw')).toEqual({ path: '/insights', search: '?a=1&b=2&tab=analyses' });
    expect(viewOf('/p/gw', '', 'gw')).toEqual({ path: '', search: '' });
    expect(viewOf('/p/gw/resources/', '', 'gw')).toEqual({ path: '/resources', search: '' });
    expect(viewOf('/p/gwx/insights', '', 'gw')).toBeNull();
    expect(viewOf('/settings', '', 'gw')).toBeNull();
    expect(viewOf('/p/gw/../settings', '', 'gw')).toBeNull();
  });

  it('only accept paths and searches that stay inside the project', () => {
    const ok = viewInputSchema.parse({ name: ' Hot ', path: '/insights', search: '?b=1&a=2' });
    expect(ok).toEqual({ name: 'Hot', path: '/insights', search: '?a=2&b=1', shared: false, pinned: false });
    for (const path of ['//evil.example', '/a/../../settings', '/a b', 'insights', '/x?y', '/a#b']) {
      expect(viewInputSchema.safeParse({ name: 'x', path, search: '' }).error?.issues[0].message, path).toBe('views.error.path');
    }
    expect(viewInputSchema.safeParse({ name: 'x', path: '/a', search: 'a=1' }).error?.issues[0].message).toBe('views.error.search');
    expect(viewInputSchema.safeParse({ name: 'x', path: '/a', search: '?a=1#frag' }).success).toBe(false);
    expect(viewInputSchema.safeParse({ name: '', path: '/a', search: '' }).error?.issues[0].message).toBe('views.error.name');
  });

  it('compare, link and group views', () => {
    expect(normalizeSearch('?')).toBe('');
    expect(normalizeSearch('z=1&a=')).toBe('?z=1');
    expect(sameView({ path: '/a', search: '?x=1&y=2' }, { path: '/a', search: '?y=2&x=1' })).toBe(true);
    expect(sameView({ path: '/a', search: '?x=1' }, { path: '/a', search: '' })).toBe(false);
    expect(samePage({ path: '/a', search: '?x=1' }, { path: '/a', search: '' })).toBe(true);
    expect(viewHref('gw', { path: '/costs', search: '?tab=budgets' })).toBe('/p/gw/costs?tab=budgets');
    expect(viewSection('/reliability/slo/abc')).toBe('reliability');
    expect(viewSection('')).toBe('');
  });
});

describe('sign-in return path', () => {
  it('keeps internal paths and drops everything that could leave the console', () => {
    expect(safeReturnPath('/oncall')).toBe('/oncall');
    expect(safeReturnPath('/p/gw/insights?tab=analyses')).toBe('/p/gw/insights?tab=analyses');
    for (const value of ['//evil.example', '/\\evil.example', 'https://evil.example', 'oncall', '', '/login', '/login?next=/x', '/api/oncall', '/a\nb', `/${'a'.repeat(400)}`, 42, null]) {
      expect(safeReturnPath(value), String(value)).toBeNull();
    }
    expect(loginPathFor('/oncall')).toBe('/login?next=%2Foncall');
    expect(loginPathFor('/')).toBe('/login');
    expect(loginPathFor('//evil')).toBe('/login');
  });
});

describe('return path of a request', () => {
  it('keeps the page and its query and drops the RSC marker', () => {
    expect(returnPathOf(new URL('http://localhost:3200/p/pay/incidents/12?tab=timeline&_rsc=1x2y'))).toBe('/p/pay/incidents/12?tab=timeline');
    expect(returnPathOf(new URL('http://localhost:3200/p/pay/insights?_rsc=abc'))).toBe('/p/pay/insights');
    expect(returnPathOf(new URL('http://localhost:3200/'))).toBe('/');
  });

  it('gives nothing for sign-in, the API and overlong addresses', () => {
    expect(returnPathOf(new URL('http://localhost:3200/login?next=/p/pay'))).toBeNull();
    expect(returnPathOf(new URL('http://localhost:3200/api/search?q=x'))).toBeNull();
    expect(returnPathOf(new URL(`http://localhost:3200/p/${'a'.repeat(400)}`))).toBeNull();
    expect(loginPathFor(returnPathOf(new URL('http://localhost:3200/p/pay/incidents/12?tab=timeline')) ?? '/')).toBe('/login?next=%2Fp%2Fpay%2Fincidents%2F12%3Ftab%3Dtimeline');
  });
});

describe('console search ranking', () => {
  it('folds Turkish letters and accents so either spelling matches', () => {
    expect(fold('İŞLEM Iğdır')).toBe('islem igdir');
    expect(queryTokens('  orders-api  #12 ')).toEqual(['orders', 'api', '#12']);
    expect(matchScore('isci', 'İşçi kuyruğu')).toBeGreaterThan(0);
  });

  it('scores exact, prefix, word and loose matches in that order', () => {
    const exact = matchScore('redis', 'redis');
    const prefix = matchScore('red', 'redis cache');
    const word = matchScore('cache', 'redis cache');
    const inside = matchScore('dis', 'redis');
    const loose = matchScore('rds', 'redis');
    expect(exact).toBe(100);
    expect(prefix).toBe(80);
    expect(word).toBe(65);
    expect(inside).toBe(45);
    expect(loose).toBeGreaterThan(0);
    expect(loose).toBeLessThan(inside);
    expect(matchScore('redis', 'nats')).toBe(0);
    expect(matchScore('redis prod', 'redis', 'staging')).toBe(0);
    expect(matchScore('redis prod', 'redis', 'prod')).toBeCloseTo((100 + 70) / 2);
    expect(matchScore('', 'anything')).toBe(0);
  });

  it('boosts the current project and severe items and caps each kind', () => {
    const hits = [
      hit({ id: 'a', kind: 'resource', score: 60, projectId: 'p2' }),
      hit({ id: 'b', kind: 'resource', score: 55, projectId: 'p1' }),
      hit({ id: 'c', kind: 'finding', score: 50, severity: 'CRIT' }),
      hit({ id: 'd', kind: 'finding', score: 50, severity: 'WARN' }),
      hit({ id: 'e', kind: 'resource', score: 0 }),
      hit({ id: 'f', kind: 'resource', score: 40 }),
    ];
    const ranked = rankHits(hits, { currentProjectId: 'p1', perKind: 2 });
    expect(ranked.map((item) => item.id)).toEqual(['b', 'c', 'd', 'a']);
    expect(rankHits(hits, { limit: 2 })).toHaveLength(2);
  });

  it('reads incident numbers typed with or without a hash', () => {
    expect(incidentNumberOf('#42')).toBe(42);
    expect(incidentNumberOf(' 7 ')).toBe(7);
    expect(incidentNumberOf('42a')).toBeNull();
  });
});
