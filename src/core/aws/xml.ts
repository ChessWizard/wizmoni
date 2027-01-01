export interface XmlElement {
  [name: string]: XmlValue;
}
export type XmlValue = string | XmlElement | (string | XmlElement)[];

const TOKENS = /<!\[CDATA\[([\s\S]*?)\]\]>|<[?!][\s\S]*?>|<(\/?)([\w.:-]+)[^>]*?(\/?)>|([^<]+)/g;
const NAMED: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

function plain(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, name: string) => {
    if (name.startsWith('#')) return String.fromCodePoint(Number(name[1] === 'x' || name[1] === 'X' ? `0${name.slice(1)}` : name.slice(1)));
    return NAMED[name] ?? all;
  });
}

interface Open {
  name: string;
  text: string;
  children: XmlElement;
  parent: boolean;
}

/** The answers of the AWS services that speak XML, as plain objects: an element with children is an object, a repeated one a list, the rest is text. */
export function parseXml(source: string): XmlElement {
  const root: Open = { name: '', text: '', children: Object.create(null) as XmlElement, parent: false };
  const stack: Open[] = [root];
  const close = (done: Open) => {
    const into = stack[stack.length - 1];
    const value = done.parent ? done.children : done.text.trim() === '' ? '' : done.text;
    const known = into.children[done.name];
    into.children[done.name] = known === undefined ? value : Array.isArray(known) ? [...known, value] : [known, value];
    into.parent = true;
  };
  for (const [, cdata, ending, name, single, text] of source.matchAll(TOKENS)) {
    const top = stack[stack.length - 1];
    if (cdata !== undefined) top.text += cdata;
    else if (text !== undefined) top.text += plain(text);
    else if (!name) continue;
    else if (ending) {
      if (stack.length < 2 || top.name !== name) throw new Error('The answer is not well-formed XML.');
      close(stack.pop()!);
    } else {
      const next: Open = { name, text: '', children: Object.create(null) as XmlElement, parent: false };
      if (single) close(next);
      else stack.push(next);
    }
  }
  if (stack.length !== 1) throw new Error('The answer is not well-formed XML.');
  return root.children;
}

export function xmlAt(value: XmlValue | undefined, ...path: string[]): XmlValue | undefined {
  let at: XmlValue | undefined = value;
  for (const name of path) {
    if (Array.isArray(at)) at = at[0];
    if (at === undefined || typeof at === 'string') return undefined;
    at = at[name];
  }
  return at;
}

export function xmlText(value: XmlValue | undefined, ...path: string[]): string {
  const found = xmlAt(value, ...path);
  const one = Array.isArray(found) ? found[0] : found;
  return typeof one === 'string' ? one.trim() : '';
}

export function xmlNumber(value: XmlValue | undefined, ...path: string[]): number | null {
  const text = xmlText(value, ...path);
  const number = Number(text);
  return text && Number.isFinite(number) ? number : null;
}

export function xmlTrue(value: XmlValue | undefined, ...path: string[]): boolean {
  return xmlText(value, ...path) === 'true';
}

/** What a list element holds, whatever its entries are called (`member`, `item` or their own name). */
export function xmlList(value: XmlValue | undefined, ...path: string[]): XmlElement[] {
  const found = xmlAt(value, ...path);
  const holder = Array.isArray(found) ? found[0] : found;
  if (!holder || typeof holder === 'string') return [];
  return Object.values(holder)
    .flat()
    .map((entry) => (typeof entry === 'string' ? { value: entry } : (entry as XmlElement)));
}

/** The entries of a list without a holder: the same element written again and again, as S3 does. */
export function xmlAll(value: XmlValue | undefined, ...path: string[]): XmlElement[] {
  const found = xmlAt(value, ...path);
  return (Array.isArray(found) ? found : found === undefined ? [] : [found]).map((entry) => (typeof entry === 'string' ? { value: entry } : entry));
}

export function xmlTexts(value: XmlValue | undefined, ...path: string[]): string[] {
  return xmlList(value, ...path).flatMap((entry) => (typeof entry.value === 'string' && entry.value ? [entry.value] : []));
}
