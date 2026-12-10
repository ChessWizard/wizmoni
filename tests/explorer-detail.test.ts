import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EXPLORER_QUERIES, explorerQuery, linkParams } from '@/core/explorer/catalog';
import { rawText, rowJson } from '@/core/explorer/detail';

const en = JSON.parse(readFileSync(join(process.cwd(), 'src/shared/i18n/messages/en.json'), 'utf8')) as Record<string, string>;
const tr = JSON.parse(readFileSync(join(process.cwd(), 'src/shared/i18n/messages/tr.json'), 'utf8')) as Record<string, string>;

describe('explorer row detail', () => {
  it('keeps every value whole and pretty-prints JSON', () => {
    const long = 'x'.repeat(5000);
    expect(rawText(long)).toHaveLength(5000);
    expect(rawText({ a: 1 })).toBe('{\n  "a": 1\n}');
    expect(rawText('{"b":[1,2]}')).toBe('{\n  "b": [\n    1,\n    2\n  ]\n}');
    expect(rawText('{not json')).toBe('{not json');
    expect(rawText(null)).toBe('');
    expect(rawText(0)).toBe('0');
  });

  it('copies a row in column order with nulls kept', () => {
    const json = rowJson([{ key: 'b' }, { key: 'a' }, { key: 'c' }], { a: 1, b: 'x' });
    expect(Object.keys(JSON.parse(json))).toEqual(['b', 'a', 'c']);
    expect(JSON.parse(json).c).toBeNull();
  });

  it('links every row to a query that exists, with its required params and labels', () => {
    for (const query of EXPLORER_QUERIES) {
      for (const link of query.rowLinks ?? []) {
        const target = explorerQuery(link.query);
        expect(target, `${query.id} → ${link.query}`).not.toBeNull();
        const names = new Set(target!.params.map((param) => param.name));
        for (const param of Object.keys(link.params)) expect(names.has(param), `${query.id} → ${link.query}.${param}`).toBe(true);
        for (const param of target!.params.filter((item) => item.required)) expect(link.params[param.name], `${query.id} → ${link.query} needs ${param.name}`).toBeDefined();
        expect(en[`explorer.link.${link.query}`], `label ${link.query}`).toBeTruthy();
        expect(tr[`explorer.link.${link.query}`], `label ${link.query}`).toBeTruthy();
      }
    }
  });

  it('opens the detail queries every database kind needs', () => {
    expect(explorerQuery('pg.activity')!.rowLinks!.map((link) => link.query)).toContain('pg.session');
    expect(explorerQuery('pg.statements')!.rowLinks!.map((link) => link.query)).toContain('pg.statement');
    expect(explorerQuery('ch.queries')!.rowLinks!.map((link) => link.query)).toContain('ch.query');
    expect(explorerQuery('ch.processes')!.rowLinks!.map((link) => link.query)).toContain('ch.query');
    expect(linkParams(explorerQuery('pg.locks')!.rowLinks![0], { blocking_pid: 42 })).toEqual({ pid: '42' });
    for (const id of ['pg.session', 'pg.statement', 'pg.setting', 'ch.query']) {
      expect(en[`explorer.q.${id}.title`]).toBeTruthy();
      expect(tr[`explorer.q.${id}.about`]).toBeTruthy();
    }
  });
});
