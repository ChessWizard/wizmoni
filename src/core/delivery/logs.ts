import type { PipelineState } from './model';

export const LINE_KINDS = ['plain', 'error', 'warning', 'notice', 'command', 'group', 'debug'] as const;
export type LineKind = (typeof LINE_KINDS)[number];

export interface LogLine {
  n: number;
  at: number | null;
  text: string;
  kind: LineKind;
}

export interface LogStep {
  number: number;
  name: string;
  state: PipelineState;
  startedAt: number | null;
  finishedAt: number | null;
}

export interface LogSection {
  step: number | null;
  name: string;
  state: PipelineState | null;
  lines: LogLine[];
  hidden: number;
  errors: number;
  warnings: number;
}

export interface ParsedLog {
  sections: LogSection[];
  lines: number;
  errors: number;
  warnings: number;
}

const STAMP = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z) ?/;
const ANSI = /\u001b\[[0-9;?]*[A-Za-z]|\u001b\][^\u0007]*\u0007/g;
const MARKER = /^##\[(group|endgroup|error|warning|notice|debug|command|section)\]/;

export const SECTION_LINE_LIMIT = 4000;
export const LOG_BYTE_LIMIT = 4_000_000;

export function stripAnsi(text: string): string {
  return text.replace(ANSI, '');
}

function stampOf(raw: string): number | null {
  const at = Date.parse(raw);
  return Number.isFinite(at) ? at : null;
}

export function parseLine(raw: string, n: number, previous: number | null): LogLine | null {
  const line = raw.replace(/^﻿/, '').replace(/\r$/, '');
  const stamp = STAMP.exec(line);
  const at = stamp ? stampOf(stamp[1]) : previous;
  let text = stripAnsi(stamp ? line.slice(stamp[0].length) : line);
  let kind: LineKind = 'plain';
  const marker = MARKER.exec(text);
  if (marker) {
    const tag = marker[1];
    text = text.slice(marker[0].length);
    if (tag === 'endgroup') return null;
    if (tag === 'group' || tag === 'section') kind = 'group';
    else if (tag === 'error' || tag === 'warning' || tag === 'notice' || tag === 'debug' || tag === 'command') kind = tag;
  } else if (text.startsWith('[command]')) {
    kind = 'command';
    text = text.slice('[command]'.length);
  } else if (/^(Error|ERROR|error)(:|\[|\s)/.test(text) || /^npm ERR!/.test(text) || /^FATAL|^fatal:/.test(text)) {
    kind = 'error';
  }
  return { n, at, text, kind };
}

function stepIndexFor(at: number | null, starts: { index: number; start: number }[], fallback: number): number {
  if (at === null || !starts.length) return fallback;
  let found = -1;
  for (const entry of starts) {
    if (entry.start <= at) found = entry.index;
    else break;
  }
  return found === -1 ? fallback : found;
}

export function parseJobLog(text: string, steps: readonly LogStep[], limit = SECTION_LINE_LIMIT): ParsedLog {
  const ordered = [...steps].sort((a, b) => a.number - b.number);
  const starts = ordered
    .map((step, index) => ({ index, start: step.startedAt === null ? null : Math.floor(step.startedAt / 1000) * 1000 }))
    .filter((entry): entry is { index: number; start: number } => entry.start !== null)
    .sort((a, b) => a.start - b.start || a.index - b.index);
  const sections: LogSection[] = ordered.map((step) => ({ step: step.number, name: step.name, state: step.state, lines: [], hidden: 0, errors: 0, warnings: 0 }));
  const loose: LogSection = { step: null, name: '', state: null, lines: [], hidden: 0, errors: 0, warnings: 0 };
  let previous: number | null = null;
  let count = 0;
  let errors = 0;
  let warnings = 0;
  const rows = text.split('\n');
  if (rows.length && rows[rows.length - 1] === '') rows.pop();
  let lastIndex = -1;
  for (const raw of rows) {
    const line = parseLine(raw, count + 1, previous);
    if (!line) continue;
    count += 1;
    previous = line.at;
    const index = stepIndexFor(line.at, starts, lastIndex);
    if (index > lastIndex) lastIndex = index;
    const section = index >= 0 ? sections[index] : loose;
    if (line.kind === 'error') {
      section.errors += 1;
      errors += 1;
    }
    if (line.kind === 'warning') {
      section.warnings += 1;
      warnings += 1;
    }
    section.lines.push(line);
  }
  const all = (loose.lines.length ? [loose, ...sections] : sections).map((section) => {
    if (section.lines.length <= limit) return section;
    const keepHead = Math.floor(limit / 4);
    const keepTail = limit - keepHead;
    const important = section.lines.slice(keepHead, section.lines.length - keepTail).filter((line) => line.kind === 'error' || line.kind === 'warning').slice(0, 200);
    return { ...section, hidden: section.lines.length - limit - important.length, lines: [...section.lines.slice(0, keepHead), ...important, ...section.lines.slice(section.lines.length - keepTail)] };
  });
  return { sections: all, lines: count, errors, warnings };
}

export function tailText(text: string, limit = LOG_BYTE_LIMIT): { text: string; truncated: boolean } {
  if (text.length <= limit) return { text, truncated: false };
  const cut = text.slice(text.length - limit);
  const newline = cut.indexOf('\n');
  return { text: newline >= 0 ? cut.slice(newline + 1) : cut, truncated: true };
}

const FAILED: readonly PipelineState[] = ['failure', 'cancelled'];

export function failureExcerpt(parsed: ParsedLog, options: { tail?: number; maxErrors?: number } = {}): string {
  const tail = options.tail ?? 80;
  const maxErrors = options.maxErrors ?? 40;
  const out: string[] = [];
  const failing = parsed.sections.filter((section) => section.state !== null && FAILED.includes(section.state));
  const chosen = failing.length ? failing : parsed.sections.filter((section) => section.errors > 0).slice(-2);
  const fallback = chosen.length ? chosen : parsed.sections.slice(-1);
  for (const section of fallback) {
    out.push(`--- step ${section.step ?? '-'}: ${section.name || 'job setup'} (${section.state ?? 'unknown'}) ---`);
    const head = section.lines.slice(0, Math.max(0, section.lines.length - tail)).filter((line) => line.kind === 'error' || line.kind === 'warning').slice(-maxErrors);
    if (head.length) {
      out.push('[earlier errors and warnings in this step]');
      for (const line of head) out.push(`${line.n}: ${line.kind === 'error' ? 'ERROR ' : 'WARN '}${line.text}`);
      out.push('[last lines of this step]');
    }
    for (const line of section.lines.slice(-tail)) out.push(`${line.n}: ${line.kind === 'error' ? 'ERROR ' : line.kind === 'warning' ? 'WARN ' : ''}${line.text}`);
  }
  return out.join('\n');
}
