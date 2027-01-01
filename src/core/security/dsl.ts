import { compareVersions, versionParts } from './versions';

export type DslValue = string | number | boolean;
export type DslVariables = Readonly<Record<string, DslValue>>;

export class DslRefused extends Error {
  constructor(readonly what: string) {
    super(what);
    this.name = 'DslRefused';
  }
}

type Token = { kind: 'text' | 'number' | 'name' | 'sign'; value: string };

const SIGNS = ['&&', '||', '==', '!=', '>=', '<=', '=~', '!~', '>', '<', '!', '+', '-', '*', '/', '(', ')', ','];
const ESCAPES: Record<string, string> = { n: '\n', r: '\r', t: '\t', '0': '\0' };

function tokens(source: string): Token[] {
  const out: Token[] = [];
  let at = 0;
  while (at < source.length) {
    const char = source[at];
    if (/\s/.test(char)) {
      at += 1;
      continue;
    }
    if (char === '"' || char === "'" || char === '`') {
      let value = '';
      at += 1;
      while (at < source.length && source[at] !== char) {
        if (source[at] === '\\' && char !== '`') {
          const next = source[at + 1] ?? '';
          const hex = next === 'x' ? /^[0-9a-f]{2}/i.exec(source.slice(at + 2))?.[0] : undefined;
          value += hex ? String.fromCharCode(Number.parseInt(hex, 16)) : (ESCAPES[next] ?? (next === char || next === '\\' ? next : `\\${next}`));
          at += hex ? 4 : 2;
        } else {
          value += source[at];
          at += 1;
        }
      }
      if (source[at] !== char) throw new DslRefused(source.slice(0, 80));
      at += 1;
      out.push({ kind: 'text', value });
      continue;
    }
    const number = /^\d+(?:\.\d+)?/.exec(source.slice(at))?.[0];
    if (number) {
      out.push({ kind: 'number', value: number });
      at += number.length;
      continue;
    }
    const name = /^[A-Za-z_][\w.-]*/.exec(source.slice(at))?.[0];
    if (name) {
      const clean = name.replace(/-+$/, '');
      out.push({ kind: 'name', value: clean });
      at += clean.length;
      continue;
    }
    const sign = SIGNS.find((item) => source.startsWith(item, at));
    if (!sign) throw new DslRefused(source.slice(at, at + 40));
    out.push({ kind: 'sign', value: sign });
    at += sign.length;
  }
  return out;
}

const FLAGS = /^\(\?([a-zA-Z]+)\)/;

/** A pattern written for Go, as the browser's engine reads it; null when it cannot. */
export function goRegex(pattern: string, ignoreCase = false): RegExp | null {
  const flags = new Set(ignoreCase ? ['i'] : []);
  const inline = FLAGS.exec(pattern);
  if (inline && /[^ims]/.test(inline[1])) return null;
  for (const flag of inline?.[1] ?? '') flags.add(flag);
  const source = pattern
    .slice(inline?.[0].length ?? 0)
    .replace(/\(\?P</g, '(?<')
    .replace(/\\A/g, '^')
    .replace(/\\z/g, '$');
  try {
    return new RegExp(source, [...flags].join(''));
  } catch {
    return null;
  }
}

const words = (value: DslValue) => String(value);
const amount = (value: DslValue) => (typeof value === 'number' ? value : Number(value));

function versionFits(version: string, rule: string): boolean {
  return rule.split(',').every((part) => {
    const match = /^\s*(>=|<=|==|!=|>|<|=)?\s*(\S+)\s*$/.exec(part);
    if (!match || !versionParts(version).length) return false;
    const order = compareVersions(version, match[2]);
    const sign = match[1] ?? '=';
    return sign === '>=' ? order >= 0 : sign === '<=' ? order <= 0 : sign === '>' ? order > 0 : sign === '<' ? order < 0 : sign === '!=' ? order !== 0 : order === 0;
  });
}

const matches = (pattern: DslValue, value: DslValue) => goRegex(words(pattern))?.test(words(value)) === true;

const FUNCTIONS: Record<string, (...args: DslValue[]) => DslValue> = {
  contains: (text, part) => words(text).includes(words(part)),
  contains_all: (text, ...parts) => parts.every((part) => words(text).includes(words(part))),
  contains_any: (text, ...parts) => parts.some((part) => words(text).includes(words(part))),
  starts_with: (text, ...parts) => parts.some((part) => words(text).startsWith(words(part))),
  ends_with: (text, ...parts) => parts.some((part) => words(text).endsWith(words(part))),
  line_starts_with: (text, ...parts) => words(text).split('\n').some((line) => parts.some((part) => line.startsWith(words(part)))),
  line_ends_with: (text, ...parts) => words(text).split('\n').some((line) => parts.some((part) => line.endsWith(words(part)))),
  equals_any: (text, ...parts) => parts.some((part) => words(text) === words(part)),
  len: (text) => words(text).length,
  tolower: (text) => words(text).toLowerCase(),
  to_lower: (text) => words(text).toLowerCase(),
  toupper: (text) => words(text).toUpperCase(),
  to_upper: (text) => words(text).toUpperCase(),
  trim_space: (text) => words(text).trim(),
  replace: (text, from, to) => words(text).replaceAll(words(from), words(to)),
  regex: (pattern, text) => matches(pattern, text),
  regex_any: (text, ...patterns) => patterns.some((pattern) => matches(pattern, text)),
  regex_all: (text, ...patterns) => patterns.every((pattern) => matches(pattern, text)),
  compare_versions: (version, ...rules) => rules.every((rule) => versionFits(words(version), words(rule))),
  to_number: (value) => amount(value),
  to_string: (value) => words(value),
};

type Node = (variables: DslVariables) => DslValue;

const truth = (value: DslValue) => value === true || (typeof value === 'string' && value !== '' && value !== 'false') || (typeof value === 'number' && value !== 0);

const same = (a: DslValue, b: DslValue) => (typeof a === 'number' || typeof b === 'number' ? amount(a) === amount(b) : words(a) === words(b));

/** The small expression language of Nuclei's matchers: comparisons and text functions, nothing that reaches outside. */
export function compileDsl(source: string): (variables: DslVariables) => boolean {
  const list = tokens(source);
  let at = 0;
  const peek = (value: string) => list[at]?.kind === 'sign' && list[at].value === value;
  const take = (value: string) => {
    if (!peek(value)) return false;
    at += 1;
    return true;
  };
  const primary = (): Node => {
    const token = list[at];
    if (!token) throw new DslRefused(source.slice(0, 80));
    if (take('(')) {
      const inside = either();
      if (!take(')')) throw new DslRefused(source.slice(0, 80));
      return inside;
    }
    at += 1;
    if (token.kind === 'text') return () => token.value;
    if (token.kind === 'number') return () => Number(token.value);
    if (token.kind !== 'name') throw new DslRefused(source.slice(0, 80));
    if (!take('(')) {
      if (token.value === 'true' || token.value === 'false') return () => token.value === 'true';
      return (variables) => variables[token.value] ?? variables[token.value.toLowerCase().replaceAll('-', '_')] ?? '';
    }
    const run = Object.hasOwn(FUNCTIONS, token.value) ? FUNCTIONS[token.value] : null;
    if (!run) throw new DslRefused(`${token.value}()`);
    const args: Node[] = [];
    if (!take(')')) {
      do args.push(either());
      while (take(','));
      if (!take(')')) throw new DslRefused(source.slice(0, 80));
    }
    return (variables) => run(...args.map((arg) => arg(variables)));
  };
  const unary = (): Node => {
    if (take('!')) {
      const inside = unary();
      return (variables) => !truth(inside(variables));
    }
    return primary();
  };
  const sum = (): Node => {
    let left = unary();
    for (;;) {
      const sign = ['+', '-', '*', '/'].find((item) => peek(item));
      if (!sign) return left;
      at += 1;
      const [a, b] = [left, unary()];
      left = (variables) => {
        const [x, y] = [a(variables), b(variables)];
        if (sign === '+') return typeof x === 'number' && typeof y === 'number' ? x + y : `${words(x)}${words(y)}`;
        return sign === '-' ? amount(x) - amount(y) : sign === '*' ? amount(x) * amount(y) : amount(x) / amount(y);
      };
    }
  };
  const compared = (): Node => {
    const left = sum();
    const sign = ['==', '!=', '>=', '<=', '=~', '!~', '>', '<'].find((item) => peek(item));
    if (!sign) return left;
    at += 1;
    const right = sum();
    return (variables) => {
      const [a, b] = [left(variables), right(variables)];
      switch (sign) {
        case '==':
          return same(a, b);
        case '!=':
          return !same(a, b);
        case '>=':
          return amount(a) >= amount(b);
        case '<=':
          return amount(a) <= amount(b);
        case '>':
          return amount(a) > amount(b);
        case '<':
          return amount(a) < amount(b);
        case '=~':
          return matches(b, a);
        default:
          return !matches(b, a);
      }
    };
  };
  const both = (): Node => {
    let left = compared();
    while (take('&&')) {
      const [a, b] = [left, compared()];
      left = (variables) => truth(a(variables)) && truth(b(variables));
    }
    return left;
  };
  const either = (): Node => {
    let left = both();
    while (take('||')) {
      const [a, b] = [left, both()];
      left = (variables) => truth(a(variables)) || truth(b(variables));
    }
    return left;
  };
  const whole = either();
  if (at !== list.length) throw new DslRefused(source.slice(0, 80));
  return (variables) => truth(whole(variables));
}
