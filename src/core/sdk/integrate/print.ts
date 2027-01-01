const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

const NAME = /^[A-Za-z_$][\w$]*$/;
const WIDE = 100;

/** What would end the script a text stands in, change how its end is read, or start PHP. */
const MARKUP = /<(?=!--|\?|\/?script)/gi;

/** A text between quotes; double ones when it holds an apostrophe. */
export const quoted = (text: string): string => (text.includes("'") && !text.includes('"') ? `"${plainText(text)}"` : `'${plainText(text).replace(/'/g, "\\'")}'`);

const plainText = (text: string): string => text.replace(/\\/g, '\\\\').replace(/\r/g, '\\r').replace(/\n/g, '\\n').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029').replace(MARKUP, '\\x3C');

/** CSS keeps its lines. Every other text is written with \n, because lines moved to the right would change it. */
export const css = (text: string): string => (text.includes('\n') ? template(text) : quoted(text));

const template = (text: string): string => `\`${text.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${').replace(MARKUP, '\\x3C')}\``;

export const indented = (text: string, depth: number): string => {
  const space = '  '.repeat(depth);
  return text.replace(/\n(?!\n|$)/g, `\n${space}`);
};

export const attribute = (text: string): string => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** Code that is written down as it is, not as a text. */
export class Code {
  constructor(readonly text: string) {}
}

export interface PrintOptions {
  /** No template strings and no short forms, for places that read old JavaScript only. */
  old?: boolean;
}

/** A value as JavaScript writes it. Short ones stay on their line. */
export function js(value: unknown, options: PrintOptions = {}): string {
  if (value instanceof Code) return value.text;
  if (typeof value === 'string') return quoted(value);
  if (Array.isArray(value)) {
    const rows = value.map((row) => js(row, options));
    const short = `[${rows.join(', ')}]`;
    if (short.length <= WIDE && !short.includes('\n')) return short;
    return `[\n${rows.map((row) => `  ${indented(row, 1)}`).join(',\n')}${options.old ? '' : ','}\n]`;
  }
  if (isObject(value)) {
    const rows = entries(value, options);
    if (!rows.length) return '{}';
    const short = `{ ${rows.join(', ')} }`;
    if (short.length <= WIDE && !short.includes('\n')) return short;
    return `{\n${rows.map((row) => `  ${indented(row, 1)}`).join(',\n')}${options.old ? '' : ','}\n}`;
  }
  return value === undefined ? 'undefined' : JSON.stringify(value);
}

function entries(value: Record<string, unknown>, options: PrintOptions): string[] {
  return Object.entries(value).filter(([, item]) => item !== undefined).map(([name, item]) => {
    if (item instanceof Code && item.text === name && !options.old) return name;
    return `${NAME.test(name) ? name : quoted(name)}: ${name === 'css' && typeof item === 'string' && !options.old ? css(item) : js(item, options)}`;
  });
}

/** An object with every part on a line of its own, as options are written. */
export function wide(value: Record<string, unknown>, options: PrintOptions = {}): string {
  const rows = entries(value, options);
  return rows.length ? `{\n${rows.map((row) => `  ${indented(row, 1)}`).join(',\n')}${options.old ? '' : ','}\n}` : '{}';
}

/** The props of a component, each on a line of its own. */
export function props(value: Record<string, unknown>): string[] {
  return Object.entries(value).filter(([, item]) => item !== undefined).map(([name, item]) => {
    if (item === true) return name;
    if (typeof item === 'string' && !/["\\\n{}<>&]/.test(item)) return `${name}="${item}"`;
    return `${name}={${js(item)}}`;
  });
}

export const lines = (...rows: readonly (string | false | null | undefined | readonly string[])[]): string => rows.flat().filter((row): row is string => typeof row === 'string').join('\n');
