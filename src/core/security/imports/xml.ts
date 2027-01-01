import { decodeEntities } from '../../knowledge/html';

export interface XmlNode {
  name: string;
  attributes: Record<string, string>;
  children: XmlNode[];
  text: string;
}

export interface XmlParent {
  name: string;
  attributes: Record<string, string>;
}

export interface XmlWanted {
  take: ReadonlySet<string>;
  skip?: ReadonlySet<string>;
  onNode: (node: XmlNode, parents: readonly XmlParent[]) => void;
  onOpen?: (element: XmlParent) => void;
}

const DEPTH_MOST = 200;
const NAME = /[^\s/>=]+/y;
const ATTRIBUTE = /\s*([^\s/>=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
const PREDEFINED: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

export class XmlUnreadable extends Error {
  constructor() {
    super('security.import.error.unreadable');
    this.name = 'XmlUnreadable';
  }
}

function resolved(text: string): string {
  if (!text.includes('&')) return text;
  return text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, body: string) => (body.startsWith('#') ? decodeEntities(whole) : (PREDEFINED[body] ?? whole)));
}

function afterDoctype(source: string, from: number): number {
  let depth = 0;
  let quote = '';
  for (let at = from; at < source.length; at += 1) {
    const char = source[at];
    if (quote) {
      if (char === quote) quote = '';
    } else if (char === '"' || char === "'") quote = char;
    else if (char === '[') depth += 1;
    else if (char === ']') depth -= 1;
    else if (char === '>' && depth <= 0) return at + 1;
  }
  throw new XmlUnreadable();
}

/** Reads an XML text once and hands over each wanted element as a tree; entities a file declares itself are never expanded. */
export function readXml(source: string, wanted: XmlWanted): void {
  const parents: XmlParent[] = [];
  const open: XmlNode[] = [];
  let skipping = 0;
  let at = source.charCodeAt(0) === 0xfeff ? 1 : 0;
  let elements = 0;
  const reading = () => open.length > 0 && skipping === 0;
  while (at < source.length) {
    const next = source.indexOf('<', at);
    if (next < 0) break;
    if (next > at && reading()) open[open.length - 1].text += resolved(source.slice(at, next));
    if (source.startsWith('<!--', next)) {
      const end = source.indexOf('-->', next + 4);
      if (end < 0) throw new XmlUnreadable();
      at = end + 3;
    } else if (source.startsWith('<![CDATA[', next)) {
      const end = source.indexOf(']]>', next + 9);
      if (end < 0) throw new XmlUnreadable();
      if (reading()) open[open.length - 1].text += source.slice(next + 9, end);
      at = end + 3;
    } else if (source.startsWith('<?', next)) {
      const end = source.indexOf('?>', next + 2);
      if (end < 0) throw new XmlUnreadable();
      at = end + 2;
    } else if (source.startsWith('<!', next)) {
      at = afterDoctype(source, next + 2);
    } else if (source[next + 1] === '/') {
      const end = source.indexOf('>', next);
      const name = source.slice(next + 2, end).trim();
      const last = parents.pop();
      if (end < 0 || !last || last.name !== name) throw new XmlUnreadable();
      at = end + 1;
      if (skipping) {
        skipping -= 1;
        continue;
      }
      const node = open.pop();
      if (node && !open.length) wanted.onNode(node, parents);
    } else {
      NAME.lastIndex = next + 1;
      const name = NAME.exec(source)?.[0];
      if (!name) throw new XmlUnreadable();
      elements += 1;
      const attributes: Record<string, string> = {};
      let cursor = NAME.lastIndex;
      for (;;) {
        ATTRIBUTE.lastIndex = cursor;
        const match = ATTRIBUTE.exec(source);
        if (!match) break;
        attributes[match[1]] = resolved(match[2] ?? match[3] ?? '');
        cursor = ATTRIBUTE.lastIndex;
      }
      while (/\s/.test(source[cursor] ?? '')) cursor += 1;
      const closed = source[cursor] === '/';
      if (closed) cursor += 1;
      if (source[cursor] !== '>') throw new XmlUnreadable();
      at = cursor + 1;
      if (skipping || wanted.skip?.has(name)) {
        if (!closed) {
          skipping += 1;
          parents.push({ name, attributes });
        }
        continue;
      }
      if (parents.length >= DEPTH_MOST) throw new XmlUnreadable();
      wanted.onOpen?.({ name, attributes });
      const inside = open.length > 0 || wanted.take.has(name);
      const node: XmlNode | null = inside ? { name, attributes, children: [], text: '' } : null;
      if (node && open.length) open[open.length - 1].children.push(node);
      if (closed) {
        if (node && !open.length) wanted.onNode(node, parents);
        continue;
      }
      parents.push({ name, attributes });
      if (node) open.push(node);
    }
  }
  if (parents.length || !elements) throw new XmlUnreadable();
}

export function child(node: XmlNode | undefined, name: string): XmlNode | undefined {
  return node?.children.find((item) => item.name === name);
}

export function childText(node: XmlNode | undefined, name: string): string {
  return child(node, name)?.text.trim() ?? '';
}

export function childrenOf(node: XmlNode | undefined, name: string): XmlNode[] {
  return node?.children.filter((item) => item.name === name) ?? [];
}

export function rootName(source: string): string {
  const cleaned = source.slice(0, 200_000).replace(/<!--[\s\S]*?-->/g, '').replace(/<\?[\s\S]*?\?>/g, '').replace(/<!DOCTYPE[^>[]*(\[[\s\S]*?\]\s*)?>/i, '');
  return /<([A-Za-z][\w:.-]*)/.exec(cleaned)?.[1] ?? '';
}
