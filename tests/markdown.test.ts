import { describe, expect, it } from 'vitest';
import type { Block, Inline } from '@/core/markdown/parse';
import { plainText } from '@/core/markdown/plain';
import { inlineText, parseInline, parseMarkdown } from '@/core/markdown/parse';

const text = (value: string): Inline => ({ kind: 'text', text: value });
const kinds = (blocks: readonly Block[]) => blocks.map((block) => block.kind);

describe('inline markdown', () => {
  it('reads emphasis, code and strike-through, nested where they are nested', () => {
    expect(parseInline('a **b *c* d** `e*f*` ~~g~~')).toEqual([
      text('a '),
      { kind: 'strong', children: [text('b '), { kind: 'em', children: [text('c')] }, text(' d')] },
      text(' '),
      { kind: 'code', text: 'e*f*' },
      text(' '),
      { kind: 'del', children: [text('g')] },
    ]);
    expect(parseInline('***both***')).toEqual([{ kind: 'strong', children: [{ kind: 'em', children: [text('both')] }] }]);
  });

  it('leaves names with underscores, lone stars and multiplication alone', () => {
    expect(parseInline('set MAX_RETRY_COUNT and snake_case_name')).toEqual([text('set MAX_RETRY_COUNT and snake_case_name')]);
    expect(parseInline('2 * 3 * 4')).toEqual([text('2 * 3 * 4')]);
    expect(parseInline('a ** b')).toEqual([text('a ** b')]);
    expect(parseInline('unfinished **bold')).toEqual([text('unfinished **bold')]);
  });

  it('keeps marks inside code spans as they are, with longer runs around backticks', () => {
    expect(parseInline('**run `a ** b` now**')).toEqual([{ kind: 'strong', children: [text('run '), { kind: 'code', text: 'a ** b' }, text(' now')] }]);
    expect(parseInline('`` a`b ``')).toEqual([{ kind: 'code', text: 'a`b' }]);
  });

  it('reads links, links with brackets and parentheses, and bare addresses without their punctuation', () => {
    expect(parseInline('[open **logs**](/p/shop/logs?q=a) now')).toEqual([{ kind: 'link', href: '/p/shop/logs?q=a', children: [text('open '), { kind: 'strong', children: [text('logs')] }] }, text(' now')]);
    expect(parseInline('[a [b]](https://x.example/a_(b))')).toEqual([{ kind: 'link', href: 'https://x.example/a_(b)', children: [text('a [b]')] }]);
    expect(parseInline('see https://docs.example.com/a_b_c.')).toEqual([text('see '), { kind: 'link', href: 'https://docs.example.com/a_b_c', children: [text('https://docs.example.com/a_b_c')] }, text('.')]);
    expect(parseInline('(https://docs.example.com/a)')).toEqual([text('('), { kind: 'link', href: 'https://docs.example.com/a', children: [text('https://docs.example.com/a')] }, text(')')]);
  });

  it('reads images, line breaks, escapes and entities', () => {
    expect(parseInline('![plan](https://x.example/p.png "t")')).toEqual([{ kind: 'image', src: 'https://x.example/p.png', alt: 'plan' }]);
    expect(parseInline('a  \nb<br>c')).toEqual([text('a'), { kind: 'break' }, text('b'), { kind: 'break' }, text('c')]);
    expect(parseInline('\\*not\\* &amp; a &lt; b')).toEqual([text('*not* & a < b')]);
  });
});

describe('markdown blocks', () => {
  it('reads headings, rules, paragraphs and quotes with a tone', () => {
    const blocks = parseMarkdown('# One ##\n\ntext\nmore\n\n---\n\n> [!WARNING]\n> careful\n>\n> - a\n\n> plain');
    expect(kinds(blocks)).toEqual(['heading', 'paragraph', 'rule', 'quote', 'quote']);
    expect(blocks[0]).toMatchObject({ level: 1, children: [text('One')] });
    expect(blocks[3]).toMatchObject({ tone: 'warning', blocks: [{ kind: 'paragraph' }, { kind: 'list' }] });
    expect(blocks[4]).toMatchObject({ tone: null });
  });

  it('keeps a fenced block whole, knows its language and says when it is still open', () => {
    const blocks = parseMarkdown('```yaml title=a\na: 1\n\n- b\n```\nafter\n~~~~md\n```js\nx\n```\n~~~~\n```sql\nselect 1');
    expect(blocks[0]).toEqual({ kind: 'code', lang: 'yaml', info: 'yaml title=a', code: 'a: 1\n\n- b', closed: true });
    expect(blocks[2]).toMatchObject({ lang: 'md', code: '```js\nx\n```', closed: true });
    expect(blocks[3]).toMatchObject({ lang: 'sql', code: 'select 1', closed: false });
  });

  it('nests lists, keeps numbering and reads tasks', () => {
    const [list] = parseMarkdown('3. first\n   - inner a\n   - inner b\n     continued\n4. second\n\n   more text\n5. [x] done');
    expect(list).toMatchObject({ kind: 'list', ordered: true, start: 3 });
    if (list.kind !== 'list') return;
    expect(list.items).toHaveLength(3);
    expect(list.items[0].blocks[1]).toMatchObject({ kind: 'list', ordered: false, items: [{}, {}] });
    expect(kinds(list.items[1].blocks)).toEqual(['paragraph', 'paragraph']);
    expect(list.items[2].checked).toBe(true);
  });

  it('accepts the two-space nesting models often write under a number', () => {
    const [list, ...rest] = parseMarkdown('1. one\n  - a\n  - b\n2. two');
    expect(rest).toEqual([]);
    expect(list.kind === 'list' && list.items.map((item) => kinds(item.blocks))).toEqual([['paragraph', 'list'], ['paragraph']]);
  });

  it('keeps code inside a list item with its own indentation', () => {
    const [list] = parseMarkdown('1. run\n   ```bash\n   if x; then\n     y\n   fi\n   ```\n2. next');
    expect(list.kind === 'list' && list.items[0].blocks[1]).toMatchObject({ kind: 'code', lang: 'bash', code: 'if x; then\n  y\nfi' });
    expect(list.kind === 'list' && list.items).toHaveLength(2);
  });

  it('separates a bullet list from a numbered one and ends a list at the next paragraph', () => {
    expect(kinds(parseMarkdown('- a\n- b\n1. c\n\ntext'))).toEqual(['list', 'list', 'paragraph']);
  });

  it('reads tables with alignment, escaped pipes and code, and pads short rows', () => {
    const [table] = parseMarkdown('| Name | Count | Note |\n|:-----|------:|:----:|\n| a\\|b | 1 | `x|y` |\n| c | 2 |');
    expect(table).toMatchObject({ kind: 'table', align: ['left', 'right', 'center'] });
    if (table.kind !== 'table') return;
    expect(table.rows.map((row) => row.map(inlineText))).toEqual([
      ['a|b', '1', 'x|y'],
      ['c', '2', ''],
    ]);
    expect(kinds(parseMarkdown('a | b\n--|--\n1 | 2'))).toEqual(['table']);
  });

  it('drops HTML comments and never loses the text of a line it does not know', () => {
    expect(parseMarkdown('<!-- secret -->\n<b>x</b>')).toEqual([{ kind: 'paragraph', children: [text('<b>x</b>')] }]);
    expect(parseMarkdown('')).toEqual([]);
  });

  it('reads any prefix of an answer without failing, as it does while one streams', () => {
    const answer = '# Plan\n\n1. **Scale** `orders`\n   - to 4\n\n| a | b |\n|---|---|\n| 1 | [x](/p/shop) |\n\n```mermaid\nflowchart LR\n A-->B\n```\n> done';
    for (let end = 0; end <= answer.length; end += 1) expect(Array.isArray(parseMarkdown(answer.slice(0, end)))).toBe(true);
  });
});

describe('plain text for previews and messages', () => {
  it('keeps the words and drops the marks and the drawings', () => {
    const text = '## Result\n\nThe **queue** grew in `orders`: [see](https://a.example)\n\n- first\n- [x] done\n\n1. one\n2. two\n\n```mermaid\nflowchart LR\nA-->B\n```\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n---\n\n> [!NOTE]\n> careful';
    expect(plainText(text)).toBe('Result\nThe queue grew in orders: see\n• first\n☑ done\n1. one\n2. two\na | b\n1 | 2\ncareful');
    expect(plainText('just a sentence')).toBe('just a sentence');
    expect(plainText('')).toBe('');
  });
});
