import { describe, expect, it, vi } from 'vitest';
import type { EntryType } from '@/core/environments/model';
import { kindOf } from '@/core/environments/model';
import { PULL_REFUSED, nginxLocation, readPullAnswer } from '@/core/environments/pull';
import type { CopyDraft, FileDraft } from '@/features/environments/bring';
import { copyChange, copyRows, exampleText, fileChange, fileRows, mayCopySecrets, moves, unreadLines, withPasted } from '@/features/environments/bring';
import { askPull } from '@/features/environments/pull-check';
import type { EntryView, EnvironmentView } from '@/services/environments/view';

const BOTH = { values: true, secretValues: true };
const PLAIN_ONLY = { values: true, secretValues: false };

const entry = (key: string, type: EntryType, value: string | null, over: Partial<EntryView> = {}): EntryView => ({
  id: `id-${key}`,
  key,
  kind: kindOf(type),
  type,
  note: '',
  version: 1,
  value: kindOf(type) === 'variable' ? value : null,
  hint: '',
  mode: null,
  warnings: [],
  twins: [],
  changedAt: 0,
  changedBy: null,
  rotateDays: null,
  expiresAt: null,
  age: 'fresh',
  stored: false,
  places: [],
  ...over,
});

const environment = (name: string, entries: EntryView[], over: Partial<EnvironmentView> = {}): EnvironmentView => ({ id: name.toLowerCase(), key: name.toLowerCase(), name, stage: 'staging', description: '', protected: false, revealable: false, storeId: null, hiddenSecrets: 0, entries, targets: [], ...over });

const file = (text: string, over: Partial<FileDraft> = {}): FileDraft => ({ text, types: {}, skipped: {}, overwrite: false, ...over });
const copy = (over: Partial<CopyDraft> = {}): CopyDraft => ({ from: 'production', secrets: false, skipped: {}, overwrite: false, ...over });

describe('values from a file', () => {
  const here = environment('Staging', [entry('LOG_LEVEL', 'config', 'info'), entry('REGION', 'config', 'europe-west1'), entry('DATABASE_URL', 'connection', null), entry('API_TOKEN', 'token', null, { version: 0 })]);
  const text = 'LOG_LEVEL=debug\nREGION=europe-west1\nDATABASE_URL=anything\nAPI_TOKEN=first-value\nFEATURE_X=on\n';

  it('says for every name whether it is new, waiting, the same or different, and keeps the type it already has', () => {
    const { rows } = fileRows(here, BOTH, file(text));
    expect(rows.map((row) => [row.key, row.standing, row.type])).toEqual([
      ['LOG_LEVEL', 'other', 'config'],
      ['REGION', 'same', 'config'],
      ['DATABASE_URL', 'other', 'connection'],
      ['API_TOKEN', 'empty', 'token'],
      ['FEATURE_X', 'new', 'config'],
    ]);
  });

  it('moves new and waiting names, and what is there only when asked', () => {
    const { rows } = fileRows(here, BOTH, file(text));
    expect(rows.filter((row) => moves(row, false)).map((row) => row.key)).toEqual(['API_TOKEN', 'FEATURE_X']);
    expect(fileChange(rows, true)).toEqual({
      op: 'import',
      input: {
        overwrite: true,
        entries: [
          { key: 'LOG_LEVEL', type: 'config', value: 'debug' },
          { key: 'DATABASE_URL', type: 'connection', value: 'anything' },
          { key: 'API_TOKEN', type: 'token', value: 'first-value' },
          { key: 'FEATURE_X', type: 'config', value: 'on' },
        ],
      },
    });
  });

  it('treats the same text under another type as a change', () => {
    expect(fileRows(here, BOTH, file('REGION=europe-west1', { types: { REGION: 'token' } })).rows).toMatchObject([{ standing: 'other', type: 'token' }]);
  });

  it('closes a row to people without the right to its new or its present kind', () => {
    const rows = fileRows(here, PLAIN_ONLY, file('LOG_LEVEL=debug\nDATABASE_URL=x\nNEW_TOKEN=abc', { types: { DATABASE_URL: 'config' } })).rows;
    expect(rows.map((row) => [row.key, row.allowed, row.on])).toEqual([
      ['LOG_LEVEL', true, true],
      ['DATABASE_URL', false, false],
      ['NEW_TOKEN', false, false],
    ]);
  });

  it('leaves out what was unticked', () => {
    const { rows } = fileRows(here, BOTH, file(text, { skipped: { FEATURE_X: true } }));
    expect(rows.filter((row) => moves(row, false)).map((row) => row.key)).toEqual(['API_TOKEN']);
  });

  it('does not complain about the line that is still being typed', () => {
    const typing = 'LOG_LEVEL=info\nnot a line\nDATABASE';
    const { invalid } = fileRows(here, BOTH, file(typing));
    expect(invalid).toEqual([2, 3]);
    expect(unreadLines(typing, invalid)).toEqual([2]);
    expect(unreadLines(`${typing}\n`, invalid)).toEqual([2, 3]);
  });

  it('puts a pasted file where the cursor is, and leaves ordinary text to the box', () => {
    expect(withPasted('A=1\n', 4, 4, 'B=2\nC=3')).toBe('A=1\nB=2\nC=3');
    expect(withPasted('A=1\nold', 4, 7, 'B=2')).toBe('A=1\nB=2');
    expect(withPasted('A=', 2, 2, 'just-a-value')).toBeNull();
  });
});

describe('values from another environment', () => {
  const source = environment('Production', [
    entry('API_TOKEN', 'token', null),
    entry('DATABASE_URL', 'connection', null, { twins: ['Staging'] }),
    entry('LOG_LEVEL', 'config', 'warn'),
    entry('REGION', 'config', 'europe-west1', { twins: ['Staging'] }),
    entry('SMTP_PASSWORD', 'password', null),
    entry('STILL_WAITING', 'token', null, { version: 0 }),
  ]);
  const here = environment('Staging', [entry('LOG_LEVEL', 'config', 'debug'), entry('REGION', 'config', 'europe-west1'), entry('DATABASE_URL', 'connection', null), entry('SMTP_PASSWORD', 'password', null, { version: 0 })]);

  it('offers settings with values and missing secrets as names', () => {
    const { rows, same } = copyRows(source, here, BOTH, copy());
    expect(rows.map((row) => [row.key, row.standing, row.named, row.value])).toEqual([
      ['API_TOKEN', 'new', true, null],
      ['LOG_LEVEL', 'other', false, 'warn'],
      ['STILL_WAITING', 'new', true, null],
    ]);
    expect(same).toBe(2);
    expect(copyChange(rows, copy())).toEqual({ op: 'copy', input: { from: 'production', secrets: false, overwrite: false, keys: ['API_TOKEN', 'STILL_WAITING'] } });
  });

  it('offers the values of secrets too when they are asked for, and fills a waiting name', () => {
    const { rows } = copyRows(source, here, BOTH, copy({ secrets: true }));
    expect(rows.map((row) => [row.key, row.standing, row.named])).toEqual([
      ['API_TOKEN', 'new', false],
      ['LOG_LEVEL', 'other', false],
      ['SMTP_PASSWORD', 'empty', false],
      ['STILL_WAITING', 'new', true],
    ]);
    expect(copyChange(rows, copy({ secrets: true, overwrite: true }))).toMatchObject({ input: { keys: ['API_TOKEN', 'LOG_LEVEL', 'SMTP_PASSWORD', 'STILL_WAITING'] } });
  });

  it('closes what a person may not write', () => {
    const { rows } = copyRows(source, here, PLAIN_ONLY, copy());
    expect(rows.filter((row) => row.on).map((row) => row.key)).toEqual(['LOG_LEVEL']);
  });

  it('lets secrets leave a protected environment only with the right to lift its protection', () => {
    expect(mayCopySecrets({ secretValues: true, protect: false }, { protected: false })).toBe(true);
    expect(mayCopySecrets({ secretValues: true, protect: false }, { protected: true })).toBe(false);
    expect(mayCopySecrets({ secretValues: true, protect: true }, { protected: true })).toBe(true);
    expect(mayCopySecrets({ secretValues: false, protect: true }, { protected: false })).toBe(false);
  });
});

describe('the example file', () => {
  it('has every name, plain settings with their values and no secret', () => {
    const text = exampleText([entry('API_TOKEN', 'token', null, { note: 'From the\npayment provider' }), entry('GREETING', 'config', 'hello world'), entry('LEAKED', 'config', 'looks-like-a-key', { warnings: ['plainSecret'] }), entry('PORT', 'config', '8080')]);
    expect(text).toBe("# From the payment provider\nAPI_TOKEN=\nGREETING='hello world'\nLEAKED=\nPORT=8080\n");
    expect(exampleText([])).toBe('');
  });
});

describe('the address servers fetch from', () => {
  const answer = (status: number, body: string) => vi.fn<typeof fetch>(async () => new Response(body, { status }));

  it('recognises wizmoni by the words of its refusal and by nothing else', async () => {
    expect(readPullAnswer(401, { error: PULL_REFUSED })).toEqual({ state: 'ok' });
    expect(readPullAnswer(401, { error: 'Sign in first' })).toEqual({ state: 'foreign', status: 'HTTP 401' });
    expect(readPullAnswer(200, null)).toEqual({ state: 'foreign', status: 'HTTP 200' });
    expect(readPullAnswer(0, null)).toEqual({ state: 'foreign', status: 'HTTP 3xx' });
    expect(await askPull('https://ops.example.com/api/env/pull', answer(404, '<html><h1>404 Not Found</h1>nginx</html>'))).toEqual({ state: 'foreign', status: 'HTTP 404' });
  });

  it('asks as a server does: without a key, without the sign-ins of the browser, without following a redirect', async () => {
    const ask = answer(401, JSON.stringify({ error: PULL_REFUSED }));
    expect(await askPull('https://ops.example.com/wizmoni/api/env/pull', ask)).toEqual({ state: 'ok' });
    expect(ask).toHaveBeenCalledWith('https://ops.example.com/wizmoni/api/env/pull', expect.objectContaining({ credentials: 'omit', redirect: 'manual', cache: 'no-store' }));
    expect(ask.mock.calls[0][1]).not.toHaveProperty('headers');
  });

  it('says so when nothing answers', async () => {
    expect(await askPull('https://ops.example.com/api/env/pull', async () => Promise.reject(new TypeError('fetch failed')))).toEqual({ state: 'lost' });
  });

  it('writes one nginx block for the path wizmoni is served under', () => {
    expect(nginxLocation('/wizmoni')).toMatch(/^location \/wizmoni \{\n/);
    expect(nginxLocation('')).toMatch(/^location \/ \{\n/);
    expect(nginxLocation('/ops', 3300)).toContain('proxy_pass http://127.0.0.1:3300;');
  });
});
