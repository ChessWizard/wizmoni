import type { EnvFileFormat } from './model';
import { KEY_PATTERN } from './model';

export interface EnvPair {
  key: string;
  value: string;
  line: number;
}

export interface ParsedEnv {
  pairs: EnvPair[];
  invalid: number[];
}

const ASSIGN = /^\s*(?:export\s+)?([^\s=#]+)\s*=(.*)$/;

function closing(text: string, quote: string): number {
  for (let index = 0; index < text.length; index += 1) {
    if (quote === '"' && text[index] === '\\') index += 1;
    else if (text[index] === quote) return index;
  }
  return -1;
}

function unescape(text: string): string {
  return text.replace(/\\([nrt"\\$`])/g, (_, char: string) => (char === 'n' ? '\n' : char === 'r' ? '\r' : char === 't' ? '\t' : char));
}

interface Span extends EnvPair {
  end: number;
}

function scan(text: string): { spans: Span[]; invalid: number[]; lines: string[] } {
  const lines = text.replace(/^\ufeff/, '').split(/\r?\n/);
  const spans: Span[] = [];
  const invalid: number[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const match = ASSIGN.exec(line);
    if (!match || !KEY_PATTERN.test(match[1])) {
      invalid.push(index + 1);
      continue;
    }
    const start = index;
    let raw = match[2].replace(/^\s+/, '');
    const quote = raw[0];
    if (quote === '"' || quote === "'" || quote === '`') {
      raw = raw.slice(1);
      let end = closing(raw, quote);
      while (end === -1 && index + 1 < lines.length) {
        index += 1;
        raw += `\n${lines[index]}`;
        end = closing(raw, quote);
      }
      if (end === -1) {
        invalid.push(start + 1);
        index = start;
        continue;
      }
      const body = raw.slice(0, end);
      spans.push({ key: match[1], value: quote === '"' ? unescape(body) : body, line: start + 1, end: index + 1 });
    } else {
      const comment = /\s+#/.exec(raw);
      spans.push({ key: match[1], value: (comment ? raw.slice(0, comment.index) : raw).trim(), line: start + 1, end: index + 1 });
    }
  }
  return { spans, invalid, lines };
}

function scanPlain(text: string): { spans: Span[]; invalid: number[]; lines: string[] } {
  const lines = text.split(/\r?\n/);
  const spans: Span[] = [];
  const invalid: number[] = [];
  lines.forEach((line, index) => {
    if (!line.trim() || line.trimStart().startsWith('#')) return;
    const at = line.indexOf('=');
    const key = (at === -1 ? line : line.slice(0, at)).trim();
    if (at === -1 || !KEY_PATTERN.test(key)) invalid.push(index + 1);
    else spans.push({ key, value: line.slice(at + 1), line: index + 1, end: index + 1 });
  });
  return { spans, invalid, lines };
}

const QUOTE_MARK = '\u0001';

function scanAs(text: string, format: EnvFileFormat): { spans: Span[]; invalid: number[]; lines: string[] } {
  if (format === 'docker') return scanPlain(text);
  if (format === 'dotenv') return scan(text);
  const found = scan(text.split("'\\''").join(QUOTE_MARK));
  return {
    invalid: found.invalid,
    lines: found.lines.map((line) => line.split(QUOTE_MARK).join("'\\''")),
    spans: found.spans.map((span) => ({ ...span, value: span.value.split(QUOTE_MARK).join("'") })),
  };
}

function lastOf({ spans, invalid }: { spans: Span[]; invalid: number[] }): ParsedEnv {
  const last = new Map<string, EnvPair>();
  for (const { key, value, line } of spans) last.set(key, { key, value, line });
  return { pairs: [...last.values()].sort((a, b) => a.line - b.line), invalid };
}

export function parseEnv(text: string): ParsedEnv {
  return lastOf(scan(text));
}

export function readEnvFile(text: string, format: EnvFileFormat): ParsedEnv {
  return lastOf(scanAs(text, format));
}

export function canWrite(value: string, format: EnvFileFormat): boolean {
  return format !== 'docker' || !/[\r\n]/.test(value);
}

export function envLine(key: string, value: string, format: EnvFileFormat): string {
  if (format === 'docker') return `${key}=${value}`;
  if (format === 'shell') return `export ${key}='${value.replace(/'/g, `'\\''`)}'`;
  if (/^[A-Za-z0-9_./:@%+,=-]*$/.test(value)) return `${key}=${value}`;
  if (!/['\r\n]/.test(value)) return `${key}='${value}'`;
  return `${key}="${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '\\$').replace(/`/g, '\\`').replace(/\n/g, '\\n').replace(/\r/g, '\\r')}"`;
}

export function envText(pairs: readonly { key: string; value: string }[], format: EnvFileFormat): string {
  return pairs.length ? `${pairs.map((pair) => envLine(pair.key, pair.value, format)).join('\n')}\n` : '';
}

export function mergeEnvFile(text: string, set: readonly { key: string; value: string }[], remove: readonly string[], format: EnvFileFormat): string {
  const { spans, lines } = scanAs(text, format);
  const wanted = new Map(set.map((pair) => [pair.key, pair.value]));
  const gone = new Set(remove);
  const byStart = new Map(spans.map((span) => [span.line, span]));
  const written = new Set<string>();
  const out: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const span = byStart.get(index + 1);
    if (!span) {
      out.push(lines[index]);
      continue;
    }
    const value = wanted.get(span.key);
    if (value !== undefined) {
      if (!written.has(span.key)) out.push(envLine(span.key, value, format));
      written.add(span.key);
    } else if (!gone.has(span.key)) {
      out.push(...lines.slice(index, span.end));
    }
    index = span.end - 1;
  }
  while (out.length && out[out.length - 1].trim() === '') out.pop();
  for (const pair of set) if (!written.has(pair.key)) out.push(envLine(pair.key, pair.value, format));
  return out.length ? `${out.join('\n')}\n` : '';
}
