import type { ChartSpec } from '../charts/spec';
import type { Align, Block, Inline } from '../markdown/parse';
import type { DocumentBlock, DocumentFact, DocumentSpec } from './model';

function written(text: string): string {
  return text
    .replace(/[\\`*[\]]/g, '\\$&')
    .replace(/<(?=[A-Za-z/!?])/g, '\\<')
    .replace(/~~/g, '\\~\\~')
    .replace(/(^|[^\p{L}\p{N}])_(?=\S)|(\S)_(?=$|[^\p{L}\p{N}])/gu, (match) => match.replace('_', '\\_'));
}

function ticked(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const mark = '`'.repeat(longest + 1);
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : '';
  return `${mark}${pad}${text}${pad}${mark}`;
}

const MARK = { strong: '**', em: '*', del: '~~' } as const;

export function inlineMarkdown(nodes: readonly Inline[]): string {
  return nodes
    .map((node) => {
      switch (node.kind) {
        case 'text':
          return written(node.text);
        case 'code':
          return ticked(node.text);
        case 'link': {
          const label = inlineMarkdown(node.children);
          return /^https?:\/\//.test(node.href) && label === written(node.href) ? node.href : `[${label}](${node.href})`;
        }
        case 'image':
          return `![${written(node.alt)}](${node.src})`;
        case 'break':
          return '  \n';
        default:
          return `${MARK[node.kind]}${inlineMarkdown(node.children)}${MARK[node.kind]}`;
      }
    })
    .join('');
}

const startless = (line: string) => line.replace(/^(\s*)(#{1,6}(?=\s|$)|[-+>](?=\s|$)|={3,}|-{3,})/, '$1\\$2').replace(/^(\s*\d{1,9})([.)])(?=\s|$)/, '$1\\$2');

const paragraphText = (nodes: readonly Inline[]) => inlineMarkdown(nodes).split('\n').map(startless).join('\n');

const cellText = (nodes: readonly Inline[]) => inlineMarkdown(nodes).replace(/\s*\n\s*/g, ' ').replace(/(?<!\\)\|/g, '\\|');

const RULER: Record<string, string> = { left: ':---', center: ':---:', right: '---:' };

function tableText(align: readonly Align[], head: readonly string[], rows: readonly (readonly string[])[]): string {
  const line = (cells: readonly string[]) => `| ${cells.join(' | ')} |`;
  return [line(head), line(head.map((_, index) => RULER[align[index] ?? ''] ?? '---')), ...rows.map(line)].join('\n');
}

function fenced(code: string, info: string): string {
  const longest = Math.max(2, ...(code.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}${info}\n${code}\n${fence}`;
}

const indented = (text: string, by: number) => {
  const pad = ' '.repeat(by);
  return text
    .split('\n')
    .map((line, index) => (index && line ? `${pad}${line}` : line))
    .join('\n');
};

const quoted = (text: string) => text.split('\n').map((line) => (line ? `> ${line}` : '>')).join('\n');

function chartText(spec: ChartSpec): string {
  const plain = (value: string) => written(value).replace(/\|/g, '\\|');
  const table = tableText(['left', ...spec.series.map(() => 'right' as const)], ['', ...spec.series.map((item) => plain(item.name))], spec.labels.map((label, index) => [plain(label), ...spec.series.map((item) => (item.values[index] === null || item.values[index] === undefined ? '' : `${item.values[index]}`))]));
  const title = [spec.title, spec.unit ? `(${spec.unit})` : ''].filter(Boolean).join(' ');
  return title ? `**${written(title)}**\n\n${table}` : table;
}

const factLine = (fact: DocumentFact) => `**${written(fact.label)}:** ${written(fact.value)}`;

function blockText(block: DocumentBlock, depth: number): string {
  switch (block.kind) {
    case 'heading':
      return `${'#'.repeat(block.level)} ${inlineMarkdown(block.children)}`;
    case 'paragraph':
      return paragraphText(block.children);
    case 'code':
      return fenced(block.code, block.info || block.lang);
    case 'list':
      return block.items
        .map((item, index) => {
          const mark = block.ordered ? `${block.start + index}.` : '-';
          const check = item.checked === null ? '' : item.checked ? '[x] ' : '[ ] ';
          return `${mark} ${check}${indented(blocksMarkdown(item.blocks, depth, block.loose), mark.length + 1)}`;
        })
        .join(block.loose ? '\n\n' : '\n');
    case 'quote':
      return quoted(`${block.tone ? `[!${block.tone.toUpperCase()}]\n` : ''}${blocksMarkdown(block.blocks, depth)}`);
    case 'table':
      return tableText(block.align, block.head.map(cellText), block.rows.map((row) => row.map(cellText)));
    case 'rule':
      return '---';
    case 'cards':
      return block.items.map((item) => `- ${factLine(item)}`).join('\n');
    case 'meter':
      return `- ${factLine(block)}`;
    case 'panel': {
      const title = `${'#'.repeat(Math.min(6, depth + 1))} ${block.tag ? `[${written(block.tag)}] ` : ''}${written(block.title)}`;
      return [title, blocksMarkdown(block.blocks, Math.min(6, depth + 1))].filter(Boolean).join('\n\n');
    }
    case 'chart':
      return chartText(block.spec);
    case 'image':
      return `*${written(block.name)}*`;
    case 'page':
      return '';
  }
}

const isLine = (block: DocumentBlock) => block.kind === 'meter';

/** Blocks written back as Markdown, so that a document made of parts is also available as text. */
export function blocksMarkdown(blocks: readonly DocumentBlock[], depth = 1, loose = true): string {
  let level = depth;
  let out = '';
  blocks.forEach((block, index) => {
    const text = blockText(block, level);
    if (block.kind === 'heading') level = block.level;
    if (!text) return;
    const before = blocks[index - 1];
    const close = before && (isLine(before) && isLine(block) ? '\n' : !loose && before.kind === 'paragraph' && block.kind === 'list' ? '\n' : '\n\n');
    out += `${out ? (close ?? '') : ''}${text}`;
  });
  return out;
}

export function specMarkdown(spec: Pick<DocumentSpec, 'title' | 'subtitle' | 'facts' | 'blocks'>): string {
  const facts = spec.facts.map((fact) => `${factLine(fact)}  `).join('\n').trimEnd();
  return `${[`# ${written(spec.title)}`, spec.subtitle ? written(spec.subtitle) : '', facts, blocksMarkdown(spec.blocks as readonly (Block | DocumentBlock)[])].filter(Boolean).join('\n\n')}\n`;
}
