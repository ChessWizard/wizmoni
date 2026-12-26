export type Inline =
  | { kind: 'text'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'strong' | 'em' | 'del'; children: Inline[] }
  | { kind: 'link'; href: string; children: Inline[] }
  | { kind: 'image'; src: string; alt: string }
  | { kind: 'break' };

export type Align = 'left' | 'center' | 'right' | null;
export type NoteTone = 'note' | 'tip' | 'important' | 'warning' | 'caution';

export interface ListItem {
  checked: boolean | null;
  blocks: Block[];
}

export type Block =
  | { kind: 'heading'; level: number; children: Inline[] }
  | { kind: 'paragraph'; children: Inline[] }
  | { kind: 'code'; lang: string; info: string; code: string; closed: boolean }
  | { kind: 'list'; ordered: boolean; start: number; loose: boolean; items: ListItem[] }
  | { kind: 'quote'; tone: NoteTone | null; blocks: Block[] }
  | { kind: 'table'; align: Align[]; head: Inline[][]; rows: Inline[][][] }
  | { kind: 'rule' };

const FENCE = /^( {0,3})(`{3,}|~{3,})\s*([^`]*)$/;
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
const RULE = /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])(?:(\s+)(.*)|\s*)$/;
const PIPED = /^\s*\|.*\|\s*$/;
const DELIMITER = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const ALERT = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/i;
const MAX_DEPTH = 12;

const indentOf = (line: string) => /^[ \t]*/.exec(line)![0].replace(/\t/g, '    ').length;

function deindent(line: string, by: number): string {
  let left = by;
  let at = 0;
  while (left > 0 && at < line.length) {
    if (line[at] === ' ') left -= 1;
    else if (line[at] === '\t') left -= 4;
    else break;
    at += 1;
  }
  return line.slice(at);
}

function splitRow(line: string): string[] {
  const cells: string[] = [];
  let cell = '';
  let ticks = 0;
  const text = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '\\' && text[index + 1] === '|') {
      cell += '|';
      index += 1;
    } else if (char === '`') {
      const run = /^`+/.exec(text.slice(index))![0].length;
      if (ticks === 0 && text.indexOf('`'.repeat(run), index + run) !== -1) ticks = run;
      else if (ticks === run) ticks = 0;
      cell += '`'.repeat(run);
      index += run - 1;
    } else if (char === '|' && ticks === 0) {
      cells.push(cell.trim());
      cell = '';
    } else cell += char;
  }
  cells.push(cell.trim());
  return cells;
}

function alignOf(cell: string): Align {
  const left = cell.startsWith(':');
  const right = cell.endsWith(':');
  return left && right ? 'center' : right ? 'right' : left ? 'left' : null;
}

function isTable(lines: readonly string[], index: number): boolean {
  if (PIPED.test(lines[index])) return true;
  const next = lines[index + 1];
  return lines[index].includes('|') && next !== undefined && next.includes('|') && DELIMITER.test(next);
}

function startsBlock(lines: readonly string[], index: number): boolean {
  const line = lines[index];
  if (FENCE.test(line) || HEADING.test(line) || RULE.test(line) || /^ {0,3}>/.test(line) || isTable(lines, index)) return true;
  const item = ITEM.exec(line);
  return Boolean(item && item[4]?.trim());
}

function readList(lines: readonly string[], from: number, depth: number): { block: Block; next: number } {
  const first = ITEM.exec(lines[from])!;
  const base = indentOf(lines[from]);
  const ordered = /\d/.test(first[2]);
  const items: { lines: string[]; blank: boolean }[] = [];
  let loose = false;
  let index = from;
  let inFence: string | null = null;
  let fenceIndent = 0;
  while (index < lines.length) {
    const line = lines[index];
    const indent = indentOf(line);
    const current = items[items.length - 1];
    if (!line.trim()) {
      if (!current) break;
      let ahead = index + 1;
      while (ahead < lines.length && !lines[ahead].trim()) ahead += 1;
      if (ahead >= lines.length) {
        index = ahead;
        break;
      }
      const upcoming = ITEM.exec(lines[ahead]);
      const deeper = indentOf(lines[ahead]) >= base + 2;
      const sibling = Boolean(upcoming) && indentOf(lines[ahead]) <= base + 1 && indentOf(lines[ahead]) >= base && /\d/.test(upcoming![2]) === ordered && !RULE.test(lines[ahead]);
      if (!deeper && !sibling && inFence === null) {
        index = ahead;
        break;
      }
      if (sibling && !deeper) loose = true;
      for (; index < ahead; index += 1) current.lines.push('');
      continue;
    }
    if (inFence !== null && current) {
      const body = deindent(line, fenceIndent);
      if (new RegExp(`^\\s*\\${inFence[0]}{${inFence.length},}\\s*$`).test(line)) inFence = null;
      current.lines.push(body);
      index += 1;
      continue;
    }
    const item = ITEM.exec(line);
    if (item && indent >= base && indent <= base + 1 && !RULE.test(line)) {
      if (/\d/.test(item[2]) !== ordered) break;
      const text = item[4] ?? '';
      items.push({ lines: [text], blank: false });
      const opened = FENCE.exec(text);
      inFence = opened ? opened[2] : null;
      fenceIndent = base + item[2].length + (item[3]?.length ?? 1);
      index += 1;
      continue;
    }
    if (!current) break;
    if (indent >= base + 2) {
      const width = base + first[2].length + 1;
      const body = deindent(line, Math.min(indent, width));
      const opened = FENCE.exec(body);
      if (opened) {
        inFence = opened[2];
        fenceIndent = Math.min(indent, width);
      }
      current.lines.push(body);
      index += 1;
      continue;
    }
    const last = current.lines[current.lines.length - 1];
    if (!last?.trim() || startsBlock(lines, index)) break;
    current.lines.push(line.trim());
    index += 1;
  }
  return {
    block: {
      kind: 'list',
      ordered,
      start: ordered ? Number.parseInt(first[2], 10) : 1,
      loose,
      items: items.map((item) => {
        const task = /^\[([ xX])\]\s+/.exec(item.lines[0]);
        const body = task ? [item.lines[0].slice(task[0].length), ...item.lines.slice(1)] : item.lines;
        return { checked: task ? task[1] !== ' ' : null, blocks: parseLines(body, depth + 1) };
      }),
    },
    next: index,
  };
}

function parseLines(lines: readonly string[], depth: number): Block[] {
  const blocks: Block[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      index += 1;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      const closing = new RegExp(`^ {0,3}\\${fence[2][0]}{${fence[2].length},}\\s*$`);
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !closing.test(lines[index])) code.push(deindent(lines[index++], fence[1].length));
      const closed = index < lines.length;
      index += 1;
      const info = fence[3].trim();
      blocks.push({ kind: 'code', lang: (/^[^\s{]+/.exec(info)?.[0] ?? '').toLowerCase().slice(0, 40), info, code: code.join('\n'), closed });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ kind: 'heading', level: heading[1].length, children: parseInline(heading[2]) });
      index += 1;
      continue;
    }
    if (RULE.test(line)) {
      blocks.push({ kind: 'rule' });
      index += 1;
      continue;
    }
    if (/^ {0,3}>/.test(line)) {
      const quote: string[] = [];
      while (index < lines.length && lines[index].trim() && (/^ {0,3}>/.test(lines[index]) || !startsBlock(lines, index))) quote.push(lines[index++].replace(/^ {0,3}> ?/, ''));
      const alert = ALERT.exec(quote[0]?.trim() ?? '');
      const body = alert ? quote.slice(1) : quote;
      blocks.push({ kind: 'quote', tone: alert ? (alert[1].toLowerCase() as NoteTone) : null, blocks: depth < MAX_DEPTH ? parseLines(body, depth + 1) : [{ kind: 'paragraph', children: parseInline(body.join('\n')) }] });
      continue;
    }
    if (isTable(lines, index)) {
      const rows: string[][] = [];
      let align: Align[] = [];
      while (index < lines.length && lines[index].trim() && lines[index].includes('|')) {
        const cells = splitRow(lines[index]);
        if (rows.length === 1 && !align.length && DELIMITER.test(lines[index])) align = cells.map(alignOf);
        else rows.push(cells);
        index += 1;
      }
      const [head = [], ...rest] = rows;
      const width = head.length;
      blocks.push({ kind: 'table', align: head.map((_, column) => align[column] ?? null), head: head.map((cell) => parseInline(cell)), rows: rest.map((row) => Array.from({ length: Math.max(width, 1) }, (_, column) => parseInline(row[column] ?? ''))) });
      continue;
    }
    if (ITEM.test(line) && depth < MAX_DEPTH) {
      const { block, next } = readList(lines, index, depth);
      blocks.push(block);
      index = Math.max(next, index + 1);
      continue;
    }
    const paragraph: string[] = [];
    while (index < lines.length && lines[index].trim() && !(paragraph.length && startsBlock(lines, index))) paragraph.push(lines[index++].replace(/^\s+/, ''));
    blocks.push({ kind: 'paragraph', children: parseInline(paragraph.join('\n')) });
  }
  return blocks;
}

const ESCAPABLE = /[\\`*_{}[\]()#+\-.!|<>~"'$:/&,;=?@^%]/;
const WORD = /[\p{L}\p{N}_]/u;
const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: '\u00a0', apos: "'" };

function closingBracket(text: string, from: number): number {
  let depth = 0;
  for (let index = from; index < text.length; index += 1) {
    if (text[index] === '\\') index += 1;
    else if (text[index] === '[') depth += 1;
    else if (text[index] === ']') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function target(text: string, from: number): { href: string; next: number } | null {
  if (text[from] !== '(') return null;
  let depth = 0;
  for (let index = from; index < text.length; index += 1) {
    if (text[index] === '\\') index += 1;
    else if (text[index] === '\n') return null;
    else if (text[index] === '(') depth += 1;
    else if (text[index] === ')') {
      depth -= 1;
      if (depth > 0) continue;
      const inner = text.slice(from + 1, index).trim();
      const href = (/^<([^>]*)>/.exec(inner)?.[1] ?? /^\S*/.exec(inner)?.[0] ?? '').replace(/\\([()])/g, '$1');
      return { href, next: index + 1 };
    }
  }
  return null;
}

function bareUrl(text: string, from: number): string | null {
  const found = /^https?:\/\/[^\s<>`]+/.exec(text.slice(from));
  if (!found) return null;
  let url = found[0];
  while (/[.,;:!?'"*_~\]]$/.test(url) || (url.endsWith(')') && url.split(')').length > url.split('(').length)) url = url.slice(0, -1);
  return url.length > 10 ? url : null;
}

const MARKS: { open: string; kind: 'strong' | 'em' | 'del' }[] = [
  { open: '**', kind: 'strong' },
  { open: '__', kind: 'strong' },
  { open: '~~', kind: 'del' },
  { open: '*', kind: 'em' },
  { open: '_', kind: 'em' },
];

function closingMark(text: string, open: string, from: number): number {
  for (let index = from; index < text.length; index += 1) {
    const char = text[index];
    if (char === '\\') {
      index += 1;
      continue;
    }
    if (char === '`') {
      const run = /^`+/.exec(text.slice(index))![0];
      const end = text.indexOf(run, index + run.length);
      index = end === -1 ? index + run.length - 1 : end + run.length - 1;
      continue;
    }
    if (!text.startsWith(open, index)) continue;
    if (open.length === 1 && text[index + 1] === open) {
      const pair = text.indexOf(open + open, index + 2);
      if (pair === -1) {
        index += 1;
        continue;
      }
      index = pair + 1;
      continue;
    }
    if (/\s/.test(text[index - 1] ?? ' ') || index === from) continue;
    if (open[0] === '_' && WORD.test(text[index + open.length] ?? '')) continue;
    if (open === '**' && text[index + 2] === '*' && text[index + 3] !== '*') return index + 1;
    return index;
  }
  return -1;
}

export function parseInline(text: string, inLink = false): Inline[] {
  const out: Inline[] = [];
  let plain = '';
  const flush = () => {
    if (plain) out.push({ kind: 'text', text: plain });
    plain = '';
  };
  let index = 0;
  scan: while (index < text.length) {
    const char = text[index];
    if (char === '\\') {
      const next = text[index + 1];
      if (next === '\n') {
        flush();
        out.push({ kind: 'break' });
        index += 2;
        continue;
      }
      if (next && ESCAPABLE.test(next)) {
        plain += next;
        index += 2;
        continue;
      }
    }
    if (char === '\n' && / {2,}$/.test(plain)) {
      plain = plain.trimEnd();
      flush();
      out.push({ kind: 'break' });
      index += 1;
      continue;
    }
    if (char === '`') {
      const run = /^`+/.exec(text.slice(index))![0];
      let end = text.indexOf(run, index + run.length);
      while (end !== -1 && (text[end + run.length] === '`' || text[end - 1] === '`')) end = text.indexOf(run, end + 1);
      if (end !== -1) {
        const code = text.slice(index + run.length, end).replace(/\n/g, ' ');
        flush();
        out.push({ kind: 'code', text: /^ .* $/.test(code) && code.trim() ? code.slice(1, -1) : code });
        index = end + run.length;
        continue;
      }
      plain += run;
      index += run.length;
      continue;
    }
    if (char === '!' && text[index + 1] === '[') {
      const end = closingBracket(text, index + 1);
      const found = end === -1 ? null : target(text, end + 1);
      if (found) {
        flush();
        out.push({ kind: 'image', src: found.href, alt: text.slice(index + 2, end) });
        index = found.next;
        continue;
      }
    }
    if (char === '[' && !inLink) {
      const end = closingBracket(text, index);
      const found = end === -1 ? null : target(text, end + 1);
      if (found && end > index + 1) {
        flush();
        out.push({ kind: 'link', href: found.href, children: parseInline(text.slice(index + 1, end), true) });
        index = found.next;
        continue;
      }
    }
    if (char === '<') {
      const line = /^<br\s*\/?>/i.exec(text.slice(index));
      if (line) {
        flush();
        out.push({ kind: 'break' });
        index += line[0].length;
        continue;
      }
      const auto = inLink ? null : /^<((?:https?:\/\/|mailto:)[^\s<>]+)>/.exec(text.slice(index));
      if (auto) {
        flush();
        out.push({ kind: 'link', href: auto[1], children: [{ kind: 'text', text: auto[1].replace(/^mailto:/, '') }] });
        index += auto[0].length;
        continue;
      }
    }
    if (char === 'h' && !inLink && !WORD.test(text[index - 1] ?? '')) {
      const url = bareUrl(text, index);
      if (url) {
        flush();
        out.push({ kind: 'link', href: url, children: [{ kind: 'text', text: url }] });
        index += url.length;
        continue;
      }
    }
    if (char === '&') {
      const entity = /^&(\w+);/.exec(text.slice(index));
      if (entity && ENTITY[entity[1]]) {
        plain += ENTITY[entity[1]];
        index += entity[0].length;
        continue;
      }
    }
    if (char === '*' || char === '_' || char === '~') {
      for (const mark of MARKS) {
        if (!text.startsWith(mark.open, index)) continue;
        const inner = index + mark.open.length;
        if (/\s/.test(text[inner] ?? ' ')) continue;
        if (char === '_' && WORD.test(text[index - 1] ?? '')) continue;
        const end = closingMark(text, mark.open, inner);
        if (end === -1) continue;
        flush();
        out.push({ kind: mark.kind, children: parseInline(text.slice(inner, end), inLink) });
        index = end + mark.open.length;
        continue scan;
      }
      const run = new RegExp(`^\\${char}+`).exec(text.slice(index))![0];
      plain += run;
      index += run.length;
      continue;
    }
    plain += char;
    index += 1;
  }
  flush();
  return out;
}

export function parseMarkdown(text: string): Block[] {
  return parseLines(text.replace(/\r\n?/g, '\n').replace(/<!--[\s\S]*?-->/g, '').split('\n'), 0);
}

export function inlineText(nodes: readonly Inline[]): string {
  return nodes
    .map((node) => {
      switch (node.kind) {
        case 'text':
        case 'code':
          return node.text;
        case 'image':
          return node.alt;
        case 'break':
          return '\n';
        default:
          return inlineText(node.children);
      }
    })
    .join('');
}
