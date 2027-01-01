import type { Block, Inline } from '../markdown/parse';
import { inlineText, parseMarkdown } from '../markdown/parse';
import { plainName } from './model';

export interface Slide {
  look: 'cover' | 'section' | 'content';
  title: Inline[];
  subtitle: Inline[];
  blocks: Block[];
  notes: string;
}

export interface SlideText {
  title: string;
  slides: Slide[];
}

const NOTES = /^(?:speaker notes?|notes?|konuşmacı notları?|konuşma notları?|notlar?)\s*:\s*/i;
const FRONT = /^\uFEFF?---[ \t]*\r?\n(?:[\w-]+[ \t]*:.*\r?\n|[ \t]+.*\r?\n|\r?\n)*---[ \t]*(?:\r?\n|$)/;
const MOST_SLIDES = 200;

const plain = (block: Block): string => {
  switch (block.kind) {
    case 'heading':
    case 'paragraph':
      return inlineText(block.children);
    case 'list':
      return block.items.map((item, index) => `${block.ordered ? `${block.start + index}.` : '•'} ${item.blocks.map(plain).join('\n')}`).join('\n');
    case 'quote':
      return block.blocks.map(plain).join('\n');
    case 'code':
      return block.code;
    case 'table':
      return [block.head, ...block.rows].map((row) => row.map(inlineText).join(' | ')).join('\n');
    case 'rule':
      return '';
  }
};

function chunksOf(blocks: readonly Block[]): Block[][] {
  const ruled = blocks.some((block) => block.kind === 'rule');
  const levels = blocks.flatMap((block) => (block.kind === 'heading' ? [block.level] : []));
  const deep = Math.min(...levels.filter((level) => levels.filter((other) => other === level).length > 1), 7);
  const chunks: Block[][] = [[]];
  blocks.forEach((block) => {
    const starts = ruled ? block.kind === 'rule' : block.kind === 'heading' && (block.level <= deep || deep > 6);
    if (starts && chunks[chunks.length - 1].length) chunks.push([]);
    if (block.kind !== 'rule') chunks[chunks.length - 1].push(block);
  });
  return chunks.filter((chunk) => chunk.length);
}

function slideOf(chunk: readonly Block[], first: boolean): Slide {
  const at = chunk.findIndex((block) => block.kind === 'heading');
  const top = at >= 0 && chunk.slice(0, at).every((block) => block.kind === 'paragraph' && block.children.every((node) => node.kind === 'image')) ? chunk[at] : null;
  const rest = chunk.filter((block) => block !== top);
  const from = rest.findIndex((block) => (block.kind === 'paragraph' || block.kind === 'quote') && NOTES.test(plain(block)));
  const blocks = from < 0 ? rest : rest.slice(0, from);
  const notes = from < 0 ? '' : rest.slice(from).map(plain).join('\n').replace(NOTES, '').trim();
  const title = top?.kind === 'heading' ? top.children : [];
  if (first && top?.kind === 'heading' && top.level === 1 && blocks.length <= 4 && blocks.every((block) => (block.kind === 'paragraph' && !block.children.some((node) => node.kind === 'image')) || (block.kind === 'heading' && block.level > 1))) {
    const subtitle = blocks.flatMap((block, index): Inline[] => [...(index ? [{ kind: 'break' } as const] : []), ...(block.kind === 'paragraph' || block.kind === 'heading' ? block.children : [])]);
    return { look: 'cover', title, subtitle, blocks: [], notes };
  }
  return { look: title.length && !blocks.length ? 'section' : 'content', title, subtitle: [], blocks: [...blocks], notes };
}

/** Markdown cut into slides: at `---` lines when there are any, otherwise at the headings that repeat. */
export function slidesFromMarkdown(markdown: string, name: string): SlideText {
  const text = markdown.replace(FRONT, '').replace(/<!--([\s\S]*?)-->/g, (_, note: string) => (NOTES.test(note.trim()) || note.trim().length > 20 ? `\n\nNotes: ${note.trim().replace(NOTES, '').replace(/\s*\n\s*/g, ' ')}\n\n` : ''));
  const slides = chunksOf(parseMarkdown(text)).slice(0, MOST_SLIDES).map((chunk, index) => slideOf(chunk, index === 0));
  const named = plainName(name);
  return { title: inlineText(slides.find((slide) => slide.title.length)?.title ?? []).trim() || named || name, slides };
}
