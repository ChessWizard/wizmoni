export type RichPart = { kind: 'text'; text: string } | { kind: 'mono'; text: string } | { kind: 'link'; text: string; url: string } | { kind: 'bold' | 'italic' | 'strike'; parts: RichPart[] };

const MARKS = { '*': 'bold', _: 'italic', '~': 'strike' } as const;

const isWordChar = (value: string | undefined) => value !== undefined && /[\p{L}\p{N}]/u.test(value);
const isSpace = (value: string | undefined) => value === undefined || /\s/.test(value);

function closing(text: string, from: number, mark: string): number {
  for (let at = from + 1; at < text.length; at += 1) {
    if (text[at] === '\n') return -1;
    if (text[at] === mark && at > from + 1 && !isSpace(text[at - 1]) && !isWordChar(text[at + 1])) return at;
  }
  return -1;
}

export function richParts(text: string): RichPart[] {
  const out: RichPart[] = [];
  let plain = '';
  const flush = () => {
    if (plain) out.push({ kind: 'text', text: plain });
    plain = '';
  };
  for (let at = 0; at < text.length; ) {
    const rest = text.slice(at);
    const block = /^```([\s\S]+?)```/.exec(rest) ?? /^`([^`\n]+)`/.exec(rest);
    if (block) {
      flush();
      out.push({ kind: 'mono', text: block[1] });
      at += block[0].length;
      continue;
    }
    const link = isWordChar(text[at - 1]) ? null : /^https?:\/\/[^\s<>]+[^\s<>.,;:!?)\]'"*_~]/i.exec(rest);
    if (link) {
      flush();
      out.push({ kind: 'link', text: link[0], url: link[0] });
      at += link[0].length;
      continue;
    }
    const kind = MARKS[text[at] as keyof typeof MARKS];
    if (kind && !isWordChar(text[at - 1]) && !isSpace(text[at + 1])) {
      const end = closing(text, at, text[at]);
      if (end > 0) {
        flush();
        out.push({ kind, parts: richParts(text.slice(at + 1, end)) });
        at = end + 1;
        continue;
      }
    }
    plain += text[at];
    at += 1;
  }
  flush();
  return out;
}
