import { helpSlug } from './model';

export const CALLOUT_TONES = ['note', 'tip', 'info', 'warning', 'danger'] as const;
export type CalloutTone = (typeof CALLOUT_TONES)[number];

export interface HelpStep {
  title: string;
  blocks: HelpBlock[];
}

export interface HelpTab {
  title: string;
  blocks: HelpBlock[];
}

export interface HelpCard {
  title: string;
  href: string | null;
  text: string;
}

export type HelpBlock =
  | { kind: 'heading'; level: 2 | 3 | 4; text: string; id: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; ordered: boolean; items: string[] }
  | { kind: 'code'; lang: string; code: string }
  | { kind: 'table'; head: string[]; rows: string[][] }
  | { kind: 'quote'; text: string }
  | { kind: 'image'; alt: string; src: string }
  | { kind: 'divider' }
  | { kind: 'callout'; tone: CalloutTone; title: string; blocks: HelpBlock[] }
  | { kind: 'steps'; steps: HelpStep[] }
  | { kind: 'faq'; question: string; blocks: HelpBlock[] }
  | { kind: 'tabs'; tabs: HelpTab[] }
  | { kind: 'cards'; cards: HelpCard[] }
  | { kind: 'error'; code: string; title: string; blocks: HelpBlock[] };

export interface TocEntry {
  id: string;
  text: string;
  level: 2 | 3;
}

const DIRECTIVE = /^:::([a-z]+)(?:\s+(.*))?$/;
const HEADING = /^(#{1,4})\s+(.+?)\s*#*$/;
const LIST = /^\s*([-*+]|\d+[.)])\s+/;
const TABLE = /^\|.*\|\s*$/;
const IMAGE = /^!\[([^\]]*)\]\((https:\/\/[^)\s]+)\)$/;
const DIVIDER = /^(?:-{3,}|\*{3,}|_{3,})$/;
const MAX_DEPTH = 3;

export function stripInline(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/(^|[^\w*])\*([^*\n]+)\*(?=[^\w*]|$)/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}

function headingId(text: string, ids: Map<string, number>): string {
  const base = helpSlug(stripInline(text)) || 'section';
  const seen = ids.get(base) ?? 0;
  ids.set(base, seen + 1);
  return seen ? `${base}-${seen + 1}` : base;
}

function collect(lines: string[], start: number): { body: string[]; next: number } {
  let depth = 1;
  let fenced = false;
  const body: string[] = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    const trimmed = lines[index].trim();
    if (trimmed.startsWith('```')) fenced = !fenced;
    else if (!fenced && DIRECTIVE.test(trimmed)) depth += 1;
    else if (!fenced && trimmed === ':::') {
      depth -= 1;
      if (depth === 0) return { body, next: index + 1 };
    }
    body.push(lines[index]);
  }
  return { body, next: lines.length };
}

function splitBy(lines: string[], marker: RegExp): { title: string; lines: string[] }[] {
  const parts: { title: string; lines: string[] }[] = [];
  let fenced = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('```')) fenced = !fenced;
    const match = fenced ? null : marker.exec(trimmed);
    if (match) parts.push({ title: match[1].trim(), lines: [] });
    else if (parts.length) parts[parts.length - 1].lines.push(line);
    else if (trimmed) parts.push({ title: '', lines: [line] });
  }
  return parts;
}

function cardOf(item: string): HelpCard {
  const link = /^\[([^\]]+)\]\(([^)\s]+)\)\s*(?:[—–:-]\s*)?(.*)$/.exec(item.trim());
  if (link) return { title: link[1].trim(), href: link[2], text: link[3].trim() };
  const bold = /^\*\*([^*]+)\*\*\s*(?:[—–:-]\s*)?(.*)$/.exec(item.trim());
  if (bold) return { title: bold[1].trim(), href: null, text: bold[2].trim() };
  const [title, ...rest] = item.split(/\s[—–]\s/);
  return { title: title.trim(), href: null, text: rest.join(' — ').trim() };
}

function directive(name: string, args: string, body: string[], ids: Map<string, number>, depth: number): HelpBlock[] {
  const inner = (lines: string[]) => parseLines(lines, ids, depth + 1);
  if ((CALLOUT_TONES as readonly string[]).includes(name)) return [{ kind: 'callout', tone: name as CalloutTone, title: args.trim(), blocks: inner(body) }];
  if (name === 'faq' || name === 'accordion' || name === 'question') return [{ kind: 'faq', question: args.trim(), blocks: inner(body) }];
  if (name === 'steps') {
    const parts = splitBy(body, /^#{2,4}\s+(.+)$/);
    if (!parts.some((part) => part.title)) return inner(body);
    return [{ kind: 'steps', steps: parts.map((part) => ({ title: part.title, blocks: inner(part.lines) })) }];
  }
  if (name === 'tabs') {
    const parts = splitBy(body, /^@tab\s+(.+)$/).filter((part) => part.title);
    if (!parts.length) return inner(body);
    return [{ kind: 'tabs', tabs: parts.map((part) => ({ title: part.title, blocks: inner(part.lines) })) }];
  }
  if (name === 'cards') {
    const cards = body.filter((line) => LIST.test(line)).map((line) => cardOf(line.replace(LIST, '')));
    return cards.length ? [{ kind: 'cards', cards }] : inner(body);
  }
  if (name === 'error') {
    const [code = '', ...title] = args.trim().split(/\s+/);
    if (!/^[A-Za-z0-9_.#:-]{1,40}$/.test(code)) return inner(body);
    return [{ kind: 'error', code, title: title.join(' ').replace(/^[—–:-]\s*/, ''), blocks: inner(body) }];
  }
  return inner(body);
}

function startsBlock(line: string): boolean {
  const trimmed = line.trim();
  return !trimmed || trimmed === ':::' || trimmed.startsWith('```') || DIRECTIVE.test(trimmed) || HEADING.test(trimmed) || LIST.test(line) || TABLE.test(trimmed) || trimmed.startsWith('>') || IMAGE.test(trimmed) || DIVIDER.test(trimmed);
}

function parseLines(lines: string[], ids: Map<string, number>, depth: number): HelpBlock[] {
  const blocks: HelpBlock[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    const trimmed = line.trim();
    if (!trimmed) {
      index += 1;
      continue;
    }
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim().split(/\s+/)[0] ?? '';
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !lines[index].trim().startsWith('```')) code.push(lines[index++]);
      index += 1;
      blocks.push({ kind: 'code', lang: lang.slice(0, 24), code: code.join('\n') });
      continue;
    }
    const opened = DIRECTIVE.exec(trimmed);
    if (opened) {
      const { body, next } = collect(lines, index);
      if (depth < MAX_DEPTH) blocks.push(...directive(opened[1], opened[2] ?? '', body, ids, depth));
      else blocks.push(...parseLines(body, ids, depth));
      index = next;
      continue;
    }
    if (trimmed === ':::') {
      index += 1;
      continue;
    }
    const heading = HEADING.exec(trimmed);
    if (heading) {
      const level = Math.min(4, Math.max(2, heading[1].length)) as 2 | 3 | 4;
      blocks.push({ kind: 'heading', level, text: heading[2], id: headingId(heading[2], ids) });
      index += 1;
      continue;
    }
    if (DIVIDER.test(trimmed)) {
      blocks.push({ kind: 'divider' });
      index += 1;
      continue;
    }
    const image = IMAGE.exec(trimmed);
    if (image) {
      blocks.push({ kind: 'image', alt: image[1], src: image[2] });
      index += 1;
      continue;
    }
    if (trimmed.startsWith('>')) {
      const quote: string[] = [];
      while (index < lines.length && lines[index].trim().startsWith('>')) quote.push(lines[index++].trim().replace(/^>\s?/, ''));
      blocks.push({ kind: 'quote', text: quote.join('\n') });
      continue;
    }
    if (LIST.test(line)) {
      const ordered = /^\s*\d+[.)]\s+/.test(line);
      const items: string[] = [];
      while (index < lines.length && LIST.test(lines[index])) {
        let item = lines[index].replace(LIST, '');
        index += 1;
        while (index < lines.length && /^\s{2,}\S/.test(lines[index]) && !LIST.test(lines[index])) item += ` ${lines[index++].trim()}`;
        items.push(item);
      }
      blocks.push({ kind: 'list', ordered, items });
      continue;
    }
    if (TABLE.test(trimmed)) {
      const rows: string[][] = [];
      while (index < lines.length && TABLE.test(lines[index].trim())) {
        const cells = lines[index]
          .trim()
          .slice(1, -1)
          .split('|')
          .map((cell) => cell.trim());
        if (!cells.every((cell) => /^:?-{2,}:?$/.test(cell))) rows.push(cells);
        index += 1;
      }
      const [head = [], ...rest] = rows;
      blocks.push({ kind: 'table', head, rows: rest });
      continue;
    }
    const paragraph: string[] = [];
    while (index < lines.length && !(paragraph.length && startsBlock(lines[index]))) {
      if (!lines[index].trim()) break;
      paragraph.push(lines[index].trim());
      index += 1;
    }
    blocks.push({ kind: 'paragraph', text: paragraph.join('\n') });
  }
  return blocks;
}

export function parseHelp(text: string): HelpBlock[] {
  return parseLines(text.replace(/\r\n?/g, '\n').split('\n'), new Map(), 0);
}

export function helpToc(blocks: readonly HelpBlock[]): TocEntry[] {
  return blocks.flatMap((block): TocEntry[] => {
    if (block.kind === 'heading' && block.level <= 3) return [{ id: block.id, text: stripInline(block.text), level: block.level as 2 | 3 }];
    if (block.kind === 'error') return [{ id: errorId(block.code), text: block.title ? `${block.code} · ${stripInline(block.title)}` : block.code, level: 2 }];
    return [];
  });
}

function textOf(blocks: readonly HelpBlock[], out: string[]): void {
  for (const block of blocks) {
    switch (block.kind) {
      case 'heading':
      case 'paragraph':
      case 'quote':
        out.push(stripInline(block.text));
        break;
      case 'list':
        out.push(...block.items.map(stripInline));
        break;
      case 'code':
        out.push(block.code);
        break;
      case 'table':
        out.push([...block.head, ...block.rows.flat()].map(stripInline).join(' '));
        break;
      case 'image':
        if (block.alt) out.push(block.alt);
        break;
      case 'callout':
        if (block.title) out.push(stripInline(block.title));
        textOf(block.blocks, out);
        break;
      case 'steps':
        for (const step of block.steps) {
          if (step.title) out.push(stripInline(step.title));
          textOf(step.blocks, out);
        }
        break;
      case 'faq':
        out.push(stripInline(block.question));
        textOf(block.blocks, out);
        break;
      case 'tabs':
        for (const tab of block.tabs) {
          out.push(stripInline(tab.title));
          textOf(tab.blocks, out);
        }
        break;
      case 'cards':
        out.push(...block.cards.map((card) => stripInline(`${card.title} ${card.text}`)));
        break;
      case 'error':
        out.push(`${block.code} ${stripInline(block.title)}`);
        textOf(block.blocks, out);
        break;
      case 'divider':
        break;
    }
  }
}

export function helpText(blocks: readonly HelpBlock[]): string {
  const out: string[] = [];
  textOf(blocks, out);
  return out.filter(Boolean).join('\n');
}

export function helpErrorCodes(blocks: readonly HelpBlock[]): string[] {
  const codes: string[] = [];
  const walk = (list: readonly HelpBlock[]) => {
    for (const block of list) {
      if (block.kind === 'error') codes.push(block.code);
      if (block.kind === 'callout' || block.kind === 'faq' || block.kind === 'error') walk(block.blocks);
      if (block.kind === 'steps') for (const step of block.steps) walk(step.blocks);
      if (block.kind === 'tabs') for (const tab of block.tabs) walk(tab.blocks);
    }
  };
  walk(blocks);
  return [...new Set(codes)];
}

export function errorId(code: string): string {
  return code.replace(/[^\w-]+/g, '-');
}

export function pageReference(target: string): { slug: string; anchor: string } | null {
  const match = /^([a-z0-9][a-z0-9-]{0,63})(?:#([\w-]{1,80}))?$/.exec(target);
  return match ? { slug: match[1], anchor: match[2] ?? '' } : null;
}

export function safeHref(target: string): 'external' | 'anchor' | 'page' | null {
  if (/^https?:\/\/[^\s]+$/.test(target) || /^mailto:[^\s@]+@[^\s@]+$/.test(target)) return 'external';
  if (/^#[\w-]{1,80}$/.test(target)) return 'anchor';
  return pageReference(target) ? 'page' : null;
}
