export type Shape = 'box' | 'round' | 'stadium' | 'subroutine' | 'database' | 'circle' | 'diamond' | 'hexagon' | 'flag' | 'slant';
export type LineStyle = 'solid' | 'dotted' | 'thick' | 'none';
export type Head = 'none' | 'arrow' | 'circle' | 'cross';
export type Direction = 'TB' | 'BT' | 'LR' | 'RL';

export interface FlowNode {
  id: string;
  label: string;
  shape: Shape;
  group: string | null;
}

export interface FlowLine {
  from: string;
  to: string;
  label: string;
  style: LineStyle;
  start: Head;
  end: Head;
}

export interface FlowGroup {
  id: string;
  title: string;
  parent: string | null;
}

export interface Flowchart {
  kind: 'flowchart';
  direction: Direction;
  nodes: FlowNode[];
  lines: FlowLine[];
  groups: FlowGroup[];
}

export interface Participant {
  id: string;
  name: string;
  actor: boolean;
}

export type SequenceItem =
  | { kind: 'message'; from: string; to: string; text: string; dashed: boolean; head: 'arrow' | 'open' | 'cross' | 'none' }
  | { kind: 'note'; over: string[]; side: 'left' | 'right' | 'over'; text: string }
  | { kind: 'open'; name: string; text: string }
  | { kind: 'branch'; name: string; text: string }
  | { kind: 'close' };

export interface Sequence {
  kind: 'sequence';
  title: string;
  numbered: boolean;
  participants: Participant[];
  items: SequenceItem[];
}

export interface Pie {
  kind: 'pie';
  title: string;
  parts: { label: string; value: number }[];
}

export type Diagram = Flowchart | Sequence | Pie;

export const DIAGRAM_NODES_MAX = 120;

const clean = (text: string) =>
  text
    .trim()
    .replace(/^"([\s\S]*)"$/, '$1')
    .replace(/^`([\s\S]*)`$/, '$1')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/\\n/g, '\n')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/#quot;|&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .trim();

const SHAPES: { open: string; close: string; shape: Shape }[] = [
  { open: '([', close: '])', shape: 'stadium' },
  { open: '[[', close: ']]', shape: 'subroutine' },
  { open: '[(', close: ')]', shape: 'database' },
  { open: '(((', close: ')))', shape: 'circle' },
  { open: '((', close: '))', shape: 'circle' },
  { open: '{{', close: '}}', shape: 'hexagon' },
  { open: '[/', close: '/]', shape: 'slant' },
  { open: '[/', close: '\\]', shape: 'slant' },
  { open: '[\\', close: '\\]', shape: 'slant' },
  { open: '[\\', close: '/]', shape: 'slant' },
  { open: '[', close: ']', shape: 'box' },
  { open: '(', close: ')', shape: 'round' },
  { open: '{', close: '}', shape: 'diamond' },
  { open: '>', close: ']', shape: 'flag' },
];

interface Cursor {
  text: string;
  at: number;
}

const skip = (cursor: Cursor) => {
  while (/\s/.test(cursor.text[cursor.at] ?? '')) cursor.at += 1;
};

function closeOf(text: string, from: number, close: string): number {
  let quoted = false;
  for (let index = from; index < text.length; index += 1) {
    if (text[index] === '"') quoted = !quoted;
    else if (!quoted && text.startsWith(close, index)) return index;
  }
  return -1;
}

function readNode(cursor: Cursor): { id: string; label: string | null; shape: Shape } | null {
  skip(cursor);
  const id = /^[\p{L}\p{N}_](?:[\p{L}\p{N}_.]|-(?![-.>])|:(?!:))*/u.exec(cursor.text.slice(cursor.at))?.[0];
  if (!id) return null;
  cursor.at += id.length;
  let label: string | null = null;
  let shape: Shape = 'box';
  for (const candidate of SHAPES) {
    if (!cursor.text.startsWith(candidate.open, cursor.at)) continue;
    const start = cursor.at + candidate.open.length;
    const end = closeOf(cursor.text, start, candidate.close);
    if (end === -1) continue;
    label = clean(cursor.text.slice(start, end));
    shape = candidate.shape;
    cursor.at = end + candidate.close.length;
    break;
  }
  const attributes = /^@\{([^}]*)\}/.exec(cursor.text.slice(cursor.at));
  if (attributes) {
    label = clean(/label:\s*("[^"]*"|[^,]+)/.exec(attributes[1])?.[1] ?? label ?? id);
    cursor.at += attributes[0].length;
  }
  const styled = /^:::[\w-]+/.exec(cursor.text.slice(cursor.at));
  if (styled) cursor.at += styled[0].length;
  return { id, label, shape };
}

const LINK = /^\s*([<ox])?(-{2,}|={2,}|-\.+-?|~{3,})(>|[ox](?![\p{L}\p{N}]))?/u;

function readLink(cursor: Cursor): { style: LineStyle; start: Head; end: Head; label: string } | null {
  const rest = cursor.text.slice(cursor.at);
  const found = LINK.exec(rest);
  if (!found) return null;
  const heads: Record<string, Head> = { '<': 'arrow', '>': 'arrow', o: 'circle', x: 'cross' };
  const start = heads[found[1] ?? ''] ?? 'none';
  let end = heads[found[3] ?? ''] ?? 'none';
  const style: LineStyle = found[2][0] === '=' ? 'thick' : found[2][0] === '~' ? 'none' : found[2].includes('.') ? 'dotted' : 'solid';
  cursor.at += found[0].length;
  let label = '';
  if (end === 'none' && /^(?:--|==|-\.+)$/.test(found[2])) {
    const closing = style === 'thick' ? /={2,}([>ox])?/ : style === 'dotted' ? /\.+-([>ox])?/ : /-{2,}([>ox])?/;
    const after = cursor.text.slice(cursor.at);
    const ended = closing.exec(after);
    const text = ended ? after.slice(0, ended.index) : '';
    if (ended && text.trim() && !/[[\](){}|]/.test(text.replace(/"[^"]*"/g, ''))) {
      label = clean(text);
      end = heads[ended[1] ?? ''] ?? 'none';
      cursor.at += ended.index + ended[0].length;
    }
  }
  const piped = /^\s*\|([^|]*)\|/.exec(cursor.text.slice(cursor.at));
  if (piped) {
    label = clean(piped[1]);
    cursor.at += piped[0].length;
  }
  return { style, start, end, label };
}

function readFlowchart(lines: readonly string[]): Flowchart | null {
  const head = /^(?:flowchart|graph)(?:-elk)?\s*(TB|TD|BT|LR|RL)?/i.exec(lines[0]);
  if (!head) return null;
  const wanted = (head[1] ?? 'TB').toUpperCase();
  const chart: Flowchart = { kind: 'flowchart', direction: wanted === 'TD' ? 'TB' : (wanted as Direction), nodes: [], lines: [], groups: [] };
  const nodes = new Map<string, FlowNode>();
  const stack: string[] = [];
  const touch = (node: { id: string; label: string | null; shape: Shape }) => {
    const known = nodes.get(node.id);
    const group = stack[stack.length - 1] ?? null;
    if (known) {
      if (node.label !== null) Object.assign(known, { label: node.label, shape: node.shape });
      if (group && !known.group) known.group = group;
      return;
    }
    const made = { id: node.id, label: node.label ?? node.id, shape: node.shape, group };
    nodes.set(node.id, made);
    chart.nodes.push(made);
  };
  const statements = [lines[0].slice(head[0].length), ...lines.slice(1)].flatMap((line) => splitStatements(line));
  for (const statement of statements) {
    const text = statement.trim();
    if (!text || /^(?:classDef|class|style|linkStyle|click|direction|accTitle|accDescr)\b/.test(text)) continue;
    const opened = /^subgraph\b\s*(.*)$/.exec(text);
    if (opened) {
      const named = /^([\p{L}\p{N}_.-]+)\s*(?:\[(.*)\])?$/u.exec(opened[1].trim());
      const id = named?.[1] ?? (opened[1].trim() || `group-${chart.groups.length + 1}`);
      chart.groups.push({ id, title: clean(named ? (named[2] ?? named[1]) : opened[1]), parent: stack[stack.length - 1] ?? null });
      stack.push(id);
      continue;
    }
    if (text === 'end') {
      stack.pop();
      continue;
    }
    const cursor: Cursor = { text, at: 0 };
    let from: string[] = [];
    let link: ReturnType<typeof readLink> = null;
    while (cursor.at < text.length) {
      const set: string[] = [];
      while (true) {
        const node = readNode(cursor);
        if (!node) break;
        if (!chart.groups.some((group) => group.id === node.id)) touch(node);
        set.push(node.id);
        skip(cursor);
        if (text[cursor.at] !== '&') break;
        cursor.at += 1;
      }
      if (!set.length) break;
      if (link) for (const a of from) for (const b of set) chart.lines.push({ from: a, to: b, label: link.label, style: link.style, start: link.start, end: link.end });
      from = set;
      link = readLink(cursor);
      if (!link) break;
    }
  }
  const first = (id: string): string | null => (nodes.has(id) ? id : (chart.nodes.find((node) => within(chart.groups, node.group, id))?.id ?? null));
  chart.lines = chart.lines.flatMap((line) => {
    const from = first(line.from);
    const to = first(line.to);
    return from && to ? [{ ...line, from, to }] : [];
  });
  return chart.nodes.length && chart.nodes.length <= DIAGRAM_NODES_MAX ? chart : null;
}

export function within(groups: readonly FlowGroup[], start: string | null, target: string): boolean {
  let current = start;
  for (let guard = 0; current && guard < 20; guard += 1) {
    if (current === target) return true;
    current = groups.find((group) => group.id === current)?.parent ?? null;
  }
  return false;
}

function splitStatements(line: string): string[] {
  const out: string[] = [];
  let quoted = false;
  let part = '';
  for (const char of line) {
    if (char === '"') quoted = !quoted;
    if (char === ';' && !quoted) {
      out.push(part);
      part = '';
    } else part += char;
  }
  return [...out, part];
}

const MESSAGE = /^(.+?)\s*(<<-->>|<<->>|-->>|->>|-->|->|--x|-x|--\)|-\))\s*([+-]?)\s*([^:]+?)\s*(?::\s*(.*))?$/;

function readSequence(lines: readonly string[]): Sequence | null {
  if (!/^sequenceDiagram\b/.test(lines[0])) return null;
  const sequence: Sequence = { kind: 'sequence', title: '', numbered: false, participants: [], items: [] };
  const known = new Map<string, Participant>();
  const touch = (id: string) => {
    if (known.has(id)) return;
    const made = { id, name: id, actor: false };
    known.set(id, made);
    sequence.participants.push(made);
  };
  let depth = 0;
  for (const raw of lines.slice(1)) {
    const line = raw.trim().replace(/;$/, '');
    if (!line || /^(?:activate|deactivate|link|links|destroy|box|accTitle|accDescr)\b/.test(line)) continue;
    const declared = /^(?:create\s+)?(participant|actor)\s+(.+?)(?:\s+as\s+(.+))?$/.exec(line);
    if (declared) {
      const id = clean(declared[2].replace(/@\{.*\}$/, ''));
      touch(id);
      Object.assign(known.get(id)!, { name: clean(declared[3] ?? declared[2]), actor: declared[1] === 'actor' });
      continue;
    }
    if (/^autonumber\b/.test(line)) {
      sequence.numbered = true;
      continue;
    }
    const titled = /^title:?\s+(.+)$/.exec(line);
    if (titled) {
      sequence.title = clean(titled[1]);
      continue;
    }
    const note = /^note\s+(left of|right of|over)\s+([^:]+):\s*(.+)$/i.exec(line);
    if (note) {
      const over = note[2].split(',').map((id) => clean(id));
      over.forEach(touch);
      sequence.items.push({ kind: 'note', over, side: note[1].toLowerCase() === 'left of' ? 'left' : note[1].toLowerCase() === 'right of' ? 'right' : 'over', text: clean(note[3]) });
      continue;
    }
    const opened = /^(loop|alt|opt|par|critical|break|rect)\b\s*(.*)$/.exec(line);
    if (opened) {
      depth += 1;
      sequence.items.push({ kind: 'open', name: opened[1], text: opened[1] === 'rect' ? '' : clean(opened[2]) });
      continue;
    }
    const branch = /^(else|and|option)\b\s*(.*)$/.exec(line);
    if (branch && depth) {
      sequence.items.push({ kind: 'branch', name: branch[1], text: clean(branch[2]) });
      continue;
    }
    if (line === 'end') {
      if (depth) sequence.items.push({ kind: 'close' });
      depth = Math.max(0, depth - 1);
      continue;
    }
    const message = MESSAGE.exec(line);
    if (message) {
      const from = clean(message[1]);
      const to = clean(message[4]);
      touch(from);
      touch(to);
      const arrow = message[2];
      sequence.items.push({ kind: 'message', from, to, text: clean(message[5] ?? ''), dashed: arrow.includes('--'), head: arrow.endsWith('x') ? 'cross' : arrow.endsWith(')') ? 'open' : arrow.endsWith('>>') ? 'arrow' : 'none' });
    }
  }
  for (; depth > 0; depth -= 1) sequence.items.push({ kind: 'close' });
  return sequence.participants.length && sequence.participants.length <= 24 && sequence.items.length <= 300 ? sequence : null;
}

function readPie(lines: readonly string[]): Pie | null {
  const head = /^pie\b(?:\s+showData)?(?:\s+title\s+(.+))?/.exec(lines[0]);
  if (!head) return null;
  let title = clean(head[1] ?? '');
  const parts: Pie['parts'] = [];
  for (const line of lines.slice(1)) {
    const titled = /^\s*title\s+(.+)$/.exec(line);
    if (titled) title = clean(titled[1]);
    const part = /^\s*"([^"]+)"\s*:\s*([\d.]+)\s*$/.exec(line);
    if (part && Number(part[2]) > 0) parts.push({ label: part[1], value: Number(part[2]) });
  }
  return parts.length ? { kind: 'pie', title, parts } : null;
}

export function readDiagram(source: string): Diagram | null {
  const body = source.replace(/\r\n?/g, '\n').replace(/^\s*---\n[\s\S]*?\n---\n/, '');
  const lines = body
    .split('\n')
    .map((line) => line.replace(/%%.*$/, '').trimEnd())
    .filter((line) => line.trim());
  if (!lines.length) return null;
  lines[0] = lines[0].trim();
  return readFlowchart(lines) ?? readSequence(lines) ?? readPie(lines);
}
