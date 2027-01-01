export type FormulaValue = number | string | boolean;
/** A cell's value, null when it is empty, undefined when it cannot be told. */
export type CellReader = (sheet: string | null, row: number, column: number) => FormulaValue | null | undefined;

class Unsolved extends Error {}

type Token = { kind: 'number'; value: number } | { kind: 'text'; value: string } | { kind: 'word'; value: string } | { kind: 'sheet'; value: string } | { kind: 'cell'; row: number; column: number } | { kind: 'sign'; value: string };
type Range = { cells: (FormulaValue | null)[] };
type Part = FormulaValue | null | Range;

const isRange = (part: Part): part is Range => part !== null && typeof part === 'object';

function columnIndex(letters: string): number {
  let value = 0;
  for (const letter of letters.toUpperCase()) value = value * 26 + letter.charCodeAt(0) - 64;
  return value - 1;
}

function tokensOf(text: string): Token[] {
  const pattern = /\s+|'((?:[^']|'')+)'!|([A-Za-z_][\w.]*)!|\$?([A-Za-z]{1,3})\$?(\d{1,7})(?![\w(])|(\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|"((?:[^"]|"")*)"|([A-Za-z][A-Za-z0-9.]*)|(<=|>=|<>|[-+*/^&=<>(),:%])/y;
  const out: Token[] = [];
  while (pattern.lastIndex < text.length) {
    const match = pattern.exec(text);
    if (!match) throw new Unsolved();
    if (match[1] !== undefined) out.push({ kind: 'sheet', value: match[1].replace(/''/g, "'") });
    else if (match[2] !== undefined) out.push({ kind: 'sheet', value: match[2] });
    else if (match[3] !== undefined) out.push({ kind: 'cell', row: Number(match[4]) - 1, column: columnIndex(match[3]) });
    else if (match[5] !== undefined) out.push({ kind: 'number', value: Number(match[5]) });
    else if (match[6] !== undefined) out.push({ kind: 'text', value: match[6].replace(/""/g, '"') });
    else if (match[7] !== undefined) out.push({ kind: 'word', value: match[7].toUpperCase() });
    else if (match[8] !== undefined) out.push({ kind: 'sign', value: match[8] });
  }
  return out;
}

function numeric(part: Part): number {
  if (isRange(part)) throw new Unsolved();
  if (part === null) return 0;
  if (typeof part === 'number') return part;
  if (typeof part === 'boolean') return part ? 1 : 0;
  const value = Number(part);
  if (!part.trim() || !Number.isFinite(value)) throw new Unsolved();
  return value;
}

const plainText = (part: Part): string => {
  if (isRange(part)) throw new Unsolved();
  return part === null ? '' : typeof part === 'boolean' ? (part ? 'TRUE' : 'FALSE') : String(part);
};

const truth = (part: Part): boolean => {
  if (typeof part === 'string') throw new Unsolved();
  return Boolean(numeric(part));
};

const numbersIn = (args: readonly Part[]): number[] => args.flatMap((part) => (isRange(part) ? part.cells.filter((cell): cell is number => typeof cell === 'number') : part === null ? [] : [numeric(part)]));

const finite = (value: number): number => {
  if (!Number.isFinite(value)) throw new Unsolved();
  return Number(value.toPrecision(15));
};

function middle(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const half = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
}

function rounded(value: number, digits: number): number {
  const factor = 10 ** digits;
  return (Math.sign(value) * Math.round(Math.abs(value) * factor * (1 + Number.EPSILON))) / factor;
}

function called(name: string, args: readonly Part[]): FormulaValue {
  const numbers = () => numbersIn(args);
  const some = () => {
    const found = numbers();
    if (!found.length) throw new Unsolved();
    return found;
  };
  switch (name) {
    case 'SUM':
      return finite(numbers().reduce((sum, value) => sum + value, 0));
    case 'PRODUCT':
      return finite(some().reduce((sum, value) => sum * value, 1));
    case 'AVERAGE':
      return finite(some().reduce((sum, value) => sum + value, 0) / some().length);
    case 'MIN':
      return numbers().reduce((low, value) => Math.min(low, value), numbers()[0] ?? 0);
    case 'MAX':
      return numbers().reduce((high, value) => Math.max(high, value), numbers()[0] ?? 0);
    case 'MEDIAN':
      return finite(middle(some()));
    case 'COUNT':
      return numbers().length;
    case 'COUNTA':
      return args.reduce<number>((sum, part) => sum + (isRange(part) ? part.cells.filter((cell) => cell !== null).length : part === null ? 0 : 1), 0);
    case 'ABS':
      return Math.abs(numeric(args[0] ?? null));
    case 'INT':
      return Math.floor(numeric(args[0] ?? null));
    case 'SQRT':
      return finite(Math.sqrt(numeric(args[0] ?? null)));
    case 'ROUND':
      return finite(rounded(numeric(args[0] ?? null), numeric(args[1] ?? null)));
    case 'IF':
      return (truth(args[0] ?? null) ? args[1] : (args[2] ?? false)) as FormulaValue;
    case 'AND':
      return args.every(truth);
    case 'OR':
      return args.some(truth);
    case 'NOT':
      return !truth(args[0] ?? null);
    default:
      throw new Unsolved();
  }
}

class Reader {
  private at = 0;
  constructor(
    private readonly tokens: readonly Token[],
    private readonly read: CellReader,
  ) {}

  private sign(...signs: string[]): string | null {
    const token = this.tokens[this.at];
    if (token?.kind !== 'sign' || !signs.includes(token.value)) return null;
    this.at += 1;
    return token.value;
  }

  whole(): Part {
    const value = this.compared();
    if (this.at !== this.tokens.length) throw new Unsolved();
    return value;
  }

  private compared(): Part {
    let left = this.joined();
    for (let sign = this.sign('=', '<>', '<=', '>=', '<', '>'); sign; sign = this.sign('=', '<>', '<=', '>=', '<', '>')) {
      const right = this.joined();
      const texts = typeof left === 'string' || typeof right === 'string';
      const [a, b] = texts ? [plainText(left).toLowerCase(), plainText(right).toLowerCase()] : [numeric(left), numeric(right)];
      left = sign === '=' ? a === b : sign === '<>' ? a !== b : sign === '<=' ? a <= b : sign === '>=' ? a >= b : sign === '<' ? a < b : a > b;
    }
    return left;
  }

  private joined(): Part {
    let left = this.sum();
    while (this.sign('&')) left = `${plainText(left)}${plainText(this.sum())}`;
    return left;
  }

  private sum(): Part {
    let left = this.term();
    for (let sign = this.sign('+', '-'); sign; sign = this.sign('+', '-')) {
      const right = numeric(this.term());
      left = finite(sign === '+' ? numeric(left) + right : numeric(left) - right);
    }
    return left;
  }

  private term(): Part {
    let left = this.power();
    for (let sign = this.sign('*', '/'); sign; sign = this.sign('*', '/')) {
      const right = numeric(this.power());
      left = finite(sign === '*' ? numeric(left) * right : numeric(left) / right);
    }
    return left;
  }

  private power(): Part {
    let left = this.signed();
    while (this.sign('^')) left = finite(numeric(left) ** numeric(this.signed()));
    return left;
  }

  private signed(): Part {
    const sign = this.sign('-', '+');
    if (sign) return sign === '-' ? -numeric(this.signed()) : this.signed();
    let value = this.single();
    while (this.sign('%')) value = finite(numeric(value) / 100);
    return value;
  }

  private cell(sheet: string | null, row: number, column: number): FormulaValue | null {
    const value = this.read(sheet, row, column);
    if (value === undefined) throw new Unsolved();
    return value;
  }

  private area(sheet: string | null, from: { row: number; column: number }): Part {
    if (!this.sign(':')) return this.cell(sheet, from.row, from.column);
    const to = this.tokens[this.at];
    if (to?.kind !== 'cell') throw new Unsolved();
    this.at += 1;
    const [top, bottom] = [Math.min(from.row, to.row), Math.max(from.row, to.row)];
    const [left, right] = [Math.min(from.column, to.column), Math.max(from.column, to.column)];
    if ((bottom - top + 1) * (right - left + 1) > 200_000) throw new Unsolved();
    const cells: (FormulaValue | null)[] = [];
    for (let row = top; row <= bottom; row += 1) for (let column = left; column <= right; column += 1) cells.push(this.cell(sheet, row, column));
    return { cells };
  }

  private single(): Part {
    const token = this.tokens[this.at];
    if (!token) throw new Unsolved();
    this.at += 1;
    if (token.kind === 'number' || token.kind === 'text') return token.value;
    if (token.kind === 'cell') return this.area(null, token);
    if (token.kind === 'sheet') {
      const cell = this.tokens[this.at];
      if (cell?.kind !== 'cell') throw new Unsolved();
      this.at += 1;
      return this.area(token.value, cell);
    }
    if (token.kind === 'word') {
      if (!this.sign('(')) {
        if (token.value === 'TRUE' || token.value === 'FALSE') return token.value === 'TRUE';
        throw new Unsolved();
      }
      const args: Part[] = [];
      if (!this.sign(')')) {
        do args.push(this.compared());
        while (this.sign(','));
        if (!this.sign(')')) throw new Unsolved();
      }
      return called(token.value, args);
    }
    if (token.value !== '(') throw new Unsolved();
    const value = this.compared();
    if (!this.sign(')')) throw new Unsolved();
    return value;
  }
}

/** The value of a simple formula, so that a program that does not count by itself still shows it; null when it is not simple. */
export function solved(formula: string, read: CellReader): FormulaValue | null {
  try {
    const value = new Reader(tokensOf(formula), read).whole();
    return isRange(value) ? null : (value ?? 0);
  } catch (error) {
    if (error instanceof Unsolved || error instanceof RangeError) return null;
    throw error;
  }
}
