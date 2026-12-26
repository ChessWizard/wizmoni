import { describe, expect, it } from 'vitest';
import { highlight } from '@/core/markdown/highlight';

const kinds = (code: string, lang: string) => highlight(code, lang).filter((token) => token.text.trim()).map((token) => [token.kind, token.text]);

describe('highlighting code', () => {
  it('never changes the text', () => {
    const samples: [string, string][] = [
      ['typescript', "const a = `x ${b}`; // note\n/* open"],
      ['bash', "curl -s 'https://a.example' | jq '.x' # why"],
      ['json', '{"a": [1, true, null, "x\\"y"]}'],
      ['yaml', 'name: web # c\nports:\n  - "80:80"\n'],
      ['sql', "SELECT count(*) FROM t WHERE a = 'it''s' -- c"],
      ['diff', '--- a\n+++ b\n@@ -1 +1 @@\n-old\n+new\n same'],
      ['python', "def f(x):\n  '''doc'''\n  return x"],
      ['brainfuck', '+-<>[].,'],
      ['', 'plain & <b>'],
    ];
    for (const [lang, code] of samples) expect(highlight(code, lang).map((token) => token.text).join('')).toBe(code);
  });

  it('marks words, strings, numbers and comments', () => {
    const ts = kinds("const a = 'x'; // note 1", 'typescript');
    expect(ts[0]).toEqual(['keyword', 'const']);
    expect(ts).toContainEqual(['string', "'x'"]);
    expect(ts.at(-1)).toEqual(['comment', '// note 1']);
    expect(kinds('a = 42', 'python')).toContainEqual(['number', '42']);
    expect(kinds('memory: 768M', 'yaml')).toContainEqual(['number', '768M']);
    expect(kinds('sleep 1.5e3', 'bash')).toContainEqual(['number', '1.5e3']);
  });

  it('marks added and removed lines of a diff', () => {
    const tokens = highlight('-old\n+new\n', 'diff');
    expect(tokens.find((token) => token.text.includes('old'))?.kind).toBe('removed');
    expect(tokens.find((token) => token.text.includes('new'))?.kind).toBe('added');
  });

  it('is not slow on a long line', () => {
    const start = performance.now();
    highlight(`"${'a\\'.repeat(20_000)}`, 'javascript');
    highlight('/*'.repeat(20_000), 'c');
    expect(performance.now() - start).toBeLessThan(1_500);
  });
});
