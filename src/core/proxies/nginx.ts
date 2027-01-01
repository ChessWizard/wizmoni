export interface NginxDirective {
  name: string;
  args: string[];
  block: NginxDirective[] | null;
  line: number;
}

interface Token {
  text: string;
  line: number;
  mark: boolean;
}

function tokens(text: string): Token[] {
  const out: Token[] = [];
  let line = 1;
  let index = 0;
  const skipRaw = () => {
    let depth = 1;
    while (index < text.length && depth > 0) {
      const char = text[index];
      if (char === '\n') line += 1;
      if (char === '{') depth += 1;
      if (char === '}') depth -= 1;
      index += 1;
    }
  };
  while (index < text.length) {
    const char = text[index];
    if (char === '\n') line += 1;
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    if (char === '#') {
      while (index < text.length && text[index] !== '\n') index += 1;
      continue;
    }
    if (char === ';' || char === '{' || char === '}') {
      out.push({ text: char, line, mark: true });
      index += 1;
      if (char === '{' && /_by_lua_block$/.test(out[out.length - 2]?.text ?? '')) {
        skipRaw();
        out.push({ text: '}', line, mark: true });
      }
      continue;
    }
    const start = line;
    let word = '';
    if (char === '"' || char === "'") {
      index += 1;
      while (index < text.length && text[index] !== char) {
        if (text[index] === '\\' && index + 1 < text.length) index += 1;
        if (text[index] === '\n') line += 1;
        word += text[index];
        index += 1;
      }
      index += 1;
    } else {
      while (index < text.length && !/[\s;]/.test(text[index])) {
        if (text[index] === '{' && text[index - 1] !== '$') break;
        if (text[index] === '}' && !/\$\{[^}]*$/.test(word)) break;
        if (text[index] === '\\' && index + 1 < text.length) {
          word += text[index];
          index += 1;
        }
        word += text[index];
        index += 1;
      }
    }
    out.push({ text: word, line: start, mark: false });
  }
  return out;
}

export function parseNginx(text: string): NginxDirective[] {
  const list = tokens(text);
  let at = 0;
  const read = (): NginxDirective[] => {
    const out: NginxDirective[] = [];
    let words: Token[] = [];
    while (at < list.length) {
      const token = list[at];
      at += 1;
      if (!token.mark) {
        words.push(token);
        continue;
      }
      if (token.text === '}') return out;
      if (words.length) out.push({ name: words[0].text, args: words.slice(1).map((word) => word.text), block: token.text === '{' ? read() : null, line: words[0].line });
      else if (token.text === '{') read();
      words = [];
    }
    return out;
  };
  const out: NginxDirective[] = [];
  while (at < list.length) out.push(...read());
  return out;
}

export function walkNginx(directives: readonly NginxDirective[], visit: (directive: NginxDirective, parents: readonly NginxDirective[], siblings: readonly NginxDirective[]) => void, parents: readonly NginxDirective[] = []): void {
  for (const directive of directives) {
    visit(directive, parents, directives);
    if (directive.block) walkNginx(directive.block, visit, [...parents, directive]);
  }
}
