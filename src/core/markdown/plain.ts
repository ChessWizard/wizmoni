import type { Block } from './parse';
import { inlineText, parseMarkdown } from './parse';

const DRAWN = new Set(['mermaid', 'svg', 'chart']);

function lines(blocks: readonly Block[]): string[] {
  return blocks.flatMap((block): string[] => {
    switch (block.kind) {
      case 'heading':
      case 'paragraph':
        return [inlineText(block.children)];
      case 'code':
        return DRAWN.has(block.lang) ? [] : block.code.split('\n');
      case 'list':
        return block.items.flatMap((item, index) => {
          const [first = '', ...rest] = lines(item.blocks);
          const mark = item.checked === null ? (block.ordered ? `${block.start + index}.` : '•') : item.checked ? '☑' : '☐';
          return [`${mark} ${first}`, ...rest.map((line) => `  ${line}`)];
        });
      case 'quote':
        return lines(block.blocks);
      case 'table':
        return [block.head, ...block.rows].map((row) => row.map(inlineText).join(' | '));
      default:
        return [];
    }
  });
}

export function plainText(markdown: string): string {
  return lines(parseMarkdown(markdown))
    .filter((line) => line.trim())
    .join('\n');
}
