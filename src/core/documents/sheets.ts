import { parseTable, tableSeparator } from '../files/model';
import type { Block } from '../markdown/parse';
import { inlineText, parseMarkdown } from '../markdown/parse';
import { plainName } from './model';

export interface SheetText {
  title: string;
  rows: string[][];
}

export interface BookText {
  title: string;
  sheets: SheetText[];
  notes: string[];
}

export type CellValue =
  | { kind: 'empty' }
  | { kind: 'text'; text: string }
  | { kind: 'number'; value: number; look: 'plain' | 'whole' | 'decimal' | 'percent' | 'dollar' | 'euro' | 'pound' | 'lira' }
  | { kind: 'date'; at: number; look: 'date' | 'minute' | 'time' }
  | { kind: 'formula'; formula: string };

const FUNCTIONS = new Set(
  'SUM AVERAGE MIN MAX COUNT COUNTA COUNTBLANK COUNTIF COUNTIFS SUMIF SUMIFS AVERAGEIF AVERAGEIFS SUMPRODUCT ROUND ROUNDUP ROUNDDOWN INT ABS MOD POWER SQRT IF IFERROR IFS AND OR NOT MEDIAN STDEV VAR LARGE SMALL RANK PERCENTILE QUARTILE LEN LEFT RIGHT MID UPPER LOWER TRIM CONCATENATE TEXT VALUE DATE YEAR MONTH DAY HOUR MINUTE SECOND DAYS WEEKDAY VLOOKUP HLOOKUP INDEX MATCH TRUE FALSE PRODUCT SUBTOTAL CEILING FLOOR LOG LOG10 LN EXP'.split(' '),
);
const PART = /'(?:[^'[\]]|'')+'!|[A-Za-z_][\w.]*!|\$?[A-Za-z]{1,3}\$?\d{1,7}(?![\w(])|\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}(?![\w(])|([A-Za-z][A-Za-z0-9.]*)\s*(?=\()|TRUE|FALSE|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|"(?:[^"]|"")*"|<=|>=|<>|[-+*/^&=<>(),:%\s]/y;

/** True for a formula that only counts with cells of the same workbook; anything that reaches outside is kept as text. */
export function safeFormula(text: string): boolean {
  if (!/^=\S/.test(text) || text.length > 2_000) return false;
  const body = text.slice(1);
  let at = 0;
  let depth = 0;
  while (at < body.length) {
    PART.lastIndex = at;
    const match = PART.exec(body);
    if (!match || !match[0]) return false;
    if (match[1] && !FUNCTIONS.has(match[1].toUpperCase())) return false;
    if (match[0] === '(') depth += 1;
    if (match[0] === ')') depth -= 1;
    if (depth < 0) return false;
    at = PART.lastIndex;
  }
  return depth === 0;
}

type Mark = 'dot' | 'comma';

const DOTTED = /^-?(?:\d+\.\d+|\d{1,3}(?:,\d{3})+\.\d+)$/;
const COMMAED = /^-?(?:\d+,\d+|\d{1,3}(?:\.\d{3})+,\d+)$/;
const EITHER = /^-?\d{1,3}[.,]\d{3}$/;
const bare = (text: string) => text.replace(/^[%$€£₺\s]+|[%$€£₺\s]+$/g, '').replace(/^\((.+)\)$/, '-$1');

/** Whether a column writes its decimals with a dot or a comma, told by the cells that can only be read one way. */
export function decimalMark(cells: readonly string[], fallback: Mark): Mark {
  const values = cells.map((cell) => bare(cell.trim())).filter((cell) => !EITHER.test(cell));
  const dots = values.filter((value) => DOTTED.test(value) || /^-?\d{1,3}(?:,\d{3}){2,}$/.test(value)).length;
  const commas = values.filter((value) => COMMAED.test(value) || /^-?\d{1,3}(?:\.\d{3}){2,}$/.test(value)).length;
  return dots === commas ? fallback : dots > commas ? 'dot' : 'comma';
}

function numberOf(text: string, mark: Mark): { value: number; grouped: boolean; decimals: boolean } | null {
  const [point, group] = mark === 'dot' ? ['.', ','] : [',', '.'];
  const digits = text.replace(/^-/, '');
  const escaped = (char: string) => (char === '.' ? '\\.' : char);
  const grouped = new RegExp(`^\\d{1,3}(?:${escaped(group)}\\d{3})+(?:${escaped(point)}\\d+)?$`).test(digits);
  if (!grouped && !new RegExp(`^(?:0|[1-9]\\d{0,14})(?:${escaped(point)}\\d{1,12})?$`).test(digits)) return null;
  const value = Number(text.split(group).join('').replace(point, '.'));
  return Number.isFinite(value) ? { value, grouped, decimals: digits.includes(point) } : null;
}

const MONEY: Record<string, 'dollar' | 'euro' | 'pound' | 'lira'> = { $: 'dollar', '€': 'euro', '£': 'pound', '₺': 'lira' };

/** What a written cell means in a spreadsheet: a number, a percentage, an amount, a date, a formula or plain text. */
export function cellValue(raw: string, mark: Mark = 'dot'): CellValue {
  const text = raw.trim();
  if (!text) return { kind: 'empty' };
  if (text.startsWith('=')) return safeFormula(text) ? { kind: 'formula', formula: text.slice(1) } : { kind: 'text', text };
  const day = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(text);
  if (day) {
    const [year, month, date, hour, minute, second] = day.slice(1).map((part) => Number(part ?? 0));
    const at = Date.UTC(year, month - 1, date, hour, minute, second);
    const back = new Date(at);
    if (year >= 1900 && back.getUTCMonth() === month - 1 && back.getUTCDate() === date && hour < 24 && minute < 60 && second < 60) return { kind: 'date', at, look: day[4] === undefined ? 'date' : day[6] === undefined ? 'minute' : 'time' };
    return { kind: 'text', text };
  }
  const share = /^(-?)%\s?([\d.,]+)$|^(-?[\d.,]+)\s?%$/.exec(text);
  if (share) {
    const found = numberOf(share[3] ?? `${share[1]}${share[2]}`, mark);
    return found ? { kind: 'number', value: Number((found.value / 100).toPrecision(15)), look: 'percent' } : { kind: 'text', text };
  }
  const money = /^(-?)([$€£₺])\s?([\d.,]+)$|^(-?[\d.,]+)\s?([$€£₺])$/.exec(text);
  if (money) {
    const found = numberOf(money[4] ?? `${money[1]}${money[3]}`, mark);
    return found ? { kind: 'number', value: found.value, look: MONEY[money[2] ?? money[5]] } : { kind: 'text', text };
  }
  const found = numberOf(text, mark);
  return found ? { kind: 'number', value: found.value, look: found.grouped ? (found.decimals ? 'decimal' : 'whole') : 'plain' } : { kind: 'text', text };
}

const written = (value: unknown): string => (value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value));

function rowsOfJson(value: unknown): string[][] | null {
  if (!Array.isArray(value) || !value.length) return null;
  if (value.every(Array.isArray)) return value.map((row: unknown[]) => row.map(written));
  if (!value.every((row) => row && typeof row === 'object' && !Array.isArray(row))) return null;
  const names = [...new Set(value.flatMap((row) => Object.keys(row as object)))];
  return [names, ...value.map((row) => names.map((name) => written((row as Record<string, unknown>)[name])))];
}

function bookOfJson(text: string): SheetText[] | null {
  if (!/^\s*[[{]/.test(text)) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const direct = rowsOfJson(value);
  if (direct) return [{ title: '', rows: direct }];
  const listed = value && typeof value === 'object' && 'sheets' in value ? (value as { sheets: unknown }).sheets : value;
  if (Array.isArray(listed)) {
    const sheets = listed.flatMap((item): SheetText[] => {
      const { name, title, rows, data } = (item ?? {}) as Record<string, unknown>;
      const found = rowsOfJson(rows ?? data);
      return found ? [{ title: written(name ?? title), rows: found }] : [];
    });
    return sheets.length ? sheets : null;
  }
  if (!listed || typeof listed !== 'object') return null;
  const sheets = Object.entries(listed).flatMap(([title, rows]): SheetText[] => {
    const found = rowsOfJson(rows);
    return found ? [{ title, rows: found }] : [];
  });
  return sheets.length ? sheets : null;
}

const textOf = (block: Block): string => {
  if (block.kind === 'paragraph' || block.kind === 'heading') return inlineText(block.children);
  if (block.kind === 'list') return block.items.map((item, index) => `${block.ordered ? `${block.start + index}.` : '•'} ${item.blocks.map(textOf).join(' ')}`).join('\n');
  if (block.kind === 'quote') return block.blocks.map(textOf).join('\n');
  return block.kind === 'code' ? block.code : '';
};

/** The tables a text holds: Markdown tables, CSV blocks, plain CSV or JSON rows. Text around the tables becomes notes. */
export function bookOf(content: string, name: string): BookText {
  const named = plainName(name) || name;
  const json = bookOfJson(content);
  if (json) return { title: named, sheets: json, notes: [] };
  const blocks = parseMarkdown(content);
  const isTable = (block: Block) => block.kind === 'table' || (block.kind === 'code' && (block.lang === 'csv' || block.lang === 'tsv') && Boolean(block.code.trim()));
  if (!blocks.some(isTable)) {
    const text = content.replace(/^\uFEFF/, '');
    const rows = parseTable(text, tableSeparator(text, name));
    if (rows.length > 1 && rows[0].length > 1) return { title: named, sheets: [{ title: '', rows }], notes: [] };
    return { title: named, sheets: [], notes: blocks.map(textOf).filter(Boolean) };
  }
  const [first] = blocks;
  const titled = first?.kind === 'heading' && first.level === 1 && !isTable(blocks[1] ?? first) ? inlineText(first.children).trim() : '';
  const sheets: SheetText[] = [];
  const notes: string[] = [];
  let heading = '';
  blocks.forEach((block, index) => {
    if (block.kind === 'heading') {
      heading = inlineText(block.children).trim();
      return;
    }
    if (block.kind === 'table') sheets.push({ title: heading, rows: [...(block.head.some((cell) => cell.length) ? [block.head.map(inlineText)] : []), ...block.rows.map((row) => row.map(inlineText))] });
    else if (block.kind === 'code' && isTable(block)) sheets.push({ title: heading || block.info.replace(/^(?:csv|tsv)\s*/, ''), rows: parseTable(block.code, tableSeparator(block.code, `table.${block.lang}`)) });
    else if (block.kind !== 'rule') {
      const text = textOf(block).trim();
      if (text) notes.push(heading && blocks[index - 1]?.kind === 'heading' ? `${heading}\n${text}` : text);
    }
  });
  return { title: titled || named, sheets, notes };
}
