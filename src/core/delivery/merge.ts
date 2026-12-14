export type DiffKind = 'equal' | 'insert' | 'delete';

export interface DiffOp {
  kind: DiffKind;
  a: number;
  b: number;
  lines: string[];
}

export const MAX_EDIT_DISTANCE = 3000;

export function splitLines(text: string): string[] {
  if (!text) return [];
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

export function lineText(line: string): string {
  return line.replace(/\r?\n$/, '');
}

function push(ops: DiffOp[], kind: DiffKind, a: number, b: number, line: string): void {
  const last = ops[ops.length - 1];
  if (last && last.kind === kind) last.lines.push(line);
  else ops.push({ kind, a, b, lines: [line] });
}

function myers(a: readonly string[], b: readonly string[], offsetA: number, offsetB: number, ops: DiffOp[]): void {
  const n = a.length;
  const m = b.length;
  if (!n && !m) return;
  if (!n) {
    for (let index = 0; index < m; index += 1) push(ops, 'insert', offsetA, offsetB + index, b[index]);
    return;
  }
  if (!m) {
    for (let index = 0; index < n; index += 1) push(ops, 'delete', offsetA + index, offsetB, a[index]);
    return;
  }
  const max = n + m;
  const limit = Math.min(max, MAX_EDIT_DISTANCE);
  const size = 2 * max + 3;
  const v = new Int32Array(size);
  const center = max + 1;
  const trace: Int32Array[] = [];
  let found = -1;
  for (let d = 0; d <= limit && found < 0; d += 1) {
    trace.push(v.slice(center - d - 1, center + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[center + k - 1] < v[center + k + 1]) ? v[center + k + 1] : v[center + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x += 1;
        y += 1;
      }
      v[center + k] = x;
      if (x >= n && y >= m) {
        found = d;
        break;
      }
    }
  }
  if (found < 0) {
    for (let index = 0; index < n; index += 1) push(ops, 'delete', offsetA + index, offsetB, a[index]);
    for (let index = 0; index < m; index += 1) push(ops, 'insert', offsetA + n, offsetB + index, b[index]);
    return;
  }
  const steps: { kind: DiffKind; x: number; y: number }[] = [];
  let x = n;
  let y = m;
  for (let d = found; d >= 0; d -= 1) {
    const row = trace[d];
    const at = (k: number) => row[k + d + 1];
    const k = x - y;
    const prevK = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const prevX = at(prevK);
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      steps.push({ kind: 'equal', x: x - 1, y: y - 1 });
      x -= 1;
      y -= 1;
    }
    if (d > 0) {
      if (x === prevX) steps.push({ kind: 'insert', x: prevX, y: prevY });
      else steps.push({ kind: 'delete', x: prevX, y: prevY });
    }
    x = prevX;
    y = prevY;
  }
  for (let index = steps.length - 1; index >= 0; index -= 1) {
    const step = steps[index];
    if (step.kind === 'equal') push(ops, 'equal', offsetA + step.x, offsetB + step.y, a[step.x]);
    else if (step.kind === 'insert') push(ops, 'insert', offsetA + step.x, offsetB + step.y, b[step.y]);
    else push(ops, 'delete', offsetA + step.x, offsetB + step.y, a[step.x]);
  }
}

export function diffLines(a: readonly string[], b: readonly string[]): DiffOp[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }
  const ops: DiffOp[] = [];
  for (let index = 0; index < start; index += 1) push(ops, 'equal', index, index, a[index]);
  myers(a.slice(start, endA), b.slice(start, endB), start, start, ops);
  for (let index = 0; index < a.length - endA; index += 1) push(ops, 'equal', endA + index, endB + index, a[endA + index]);
  return ops;
}

export interface Hunk {
  oStart: number;
  oLength: number;
  sStart: number;
  sLength: number;
}

export function hunksOf(ops: readonly DiffOp[]): Hunk[] {
  const hunks: Hunk[] = [];
  let current: Hunk | null = null;
  for (const op of ops) {
    if (op.kind === 'equal') {
      if (current) hunks.push(current);
      current = null;
      continue;
    }
    if (!current) current = { oStart: op.a, oLength: 0, sStart: op.b, sLength: 0 };
    if (op.kind === 'delete') current.oLength += op.lines.length;
    else current.sLength += op.lines.length;
  }
  if (current) hunks.push(current);
  return hunks;
}

export type MergeChunk = { kind: 'stable'; lines: string[] } | { kind: 'conflict'; base: string[]; ours: string[]; theirs: string[] };

function same(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((line, index) => line === b[index]);
}

export function merge3(base: readonly string[], ours: readonly string[], theirs: readonly string[]): MergeChunk[] {
  type Tagged = Hunk & { side: 'ours' | 'theirs' };
  const hunks: Tagged[] = [...hunksOf(diffLines(base, ours)).map((hunk) => ({ ...hunk, side: 'ours' as const })), ...hunksOf(diffLines(base, theirs)).map((hunk) => ({ ...hunk, side: 'theirs' as const }))].sort(
    (left, right) => left.oStart - right.oStart || (left.side === right.side ? 0 : left.side === 'ours' ? -1 : 1),
  );
  const chunks: MergeChunk[] = [];
  const stable = (lines: readonly string[]) => {
    if (!lines.length) return;
    const last = chunks[chunks.length - 1];
    if (last && last.kind === 'stable') last.lines.push(...lines);
    else chunks.push({ kind: 'stable', lines: [...lines] });
  };
  let offset = 0;
  let index = 0;
  while (index < hunks.length) {
    const first = hunks[index];
    const regionStart = first.oStart;
    let regionEnd = first.oStart + first.oLength;
    const region: Tagged[] = [first];
    index += 1;
    while (index < hunks.length && hunks[index].oStart <= regionEnd) {
      const next = hunks[index];
      regionEnd = Math.max(regionEnd, next.oStart + next.oLength);
      region.push(next);
      index += 1;
    }
    stable(base.slice(offset, regionStart));
    const sides = new Set(region.map((hunk) => hunk.side));
    if (sides.size === 1) {
      const side = first.side === 'ours' ? ours : theirs;
      for (let position = 0; position < region.length; position += 1) {
        const hunk = region[position];
        if (position > 0) stable(base.slice(region[position - 1].oStart + region[position - 1].oLength, hunk.oStart));
        stable(side.slice(hunk.sStart, hunk.sStart + hunk.sLength));
      }
    } else {
      const span = (side: 'ours' | 'theirs', lines: readonly string[]) => {
        const own = region.filter((hunk) => hunk.side === side);
        const oMin = Math.min(...own.map((hunk) => hunk.oStart));
        const oMax = Math.max(...own.map((hunk) => hunk.oStart + hunk.oLength));
        const sMin = Math.min(...own.map((hunk) => hunk.sStart));
        const sMax = Math.max(...own.map((hunk) => hunk.sStart + hunk.sLength));
        return lines.slice(sMin + (regionStart - oMin), sMax + (regionEnd - oMax));
      };
      const ourLines = span('ours', ours);
      const theirLines = span('theirs', theirs);
      const baseLines = base.slice(regionStart, regionEnd);
      if (same(ourLines, theirLines)) stable(ourLines);
      else if (same(ourLines, baseLines)) stable(theirLines);
      else if (same(theirLines, baseLines)) stable(ourLines);
      else chunks.push({ kind: 'conflict', base: baseLines, ours: ourLines, theirs: theirLines });
    }
    offset = regionEnd;
  }
  stable(base.slice(offset));
  return chunks;
}

export function conflictCount(chunks: readonly MergeChunk[]): number {
  return chunks.filter((chunk) => chunk.kind === 'conflict').length;
}

export const RESOLUTIONS = ['ours', 'theirs', 'oursThenTheirs', 'theirsThenOurs', 'base', 'custom'] as const;
export type ResolutionChoice = (typeof RESOLUTIONS)[number];

export interface Resolution {
  choice: ResolutionChoice;
  text?: string;
}

function joinBlocks(first: readonly string[], second: readonly string[]): string[] {
  if (!first.length) return [...second];
  if (!second.length) return [...first];
  const head = [...first];
  const last = head[head.length - 1];
  if (!last.endsWith('\n')) head[head.length - 1] = `${last}\n`;
  return [...head, ...second];
}

export function resolvedLines(chunk: Extract<MergeChunk, { kind: 'conflict' }>, resolution: Resolution): string[] {
  switch (resolution.choice) {
    case 'ours':
      return [...chunk.ours];
    case 'theirs':
      return [...chunk.theirs];
    case 'oursThenTheirs':
      return joinBlocks(chunk.ours, chunk.theirs);
    case 'theirsThenOurs':
      return joinBlocks(chunk.theirs, chunk.ours);
    case 'base':
      return [...chunk.base];
    case 'custom':
      return splitLines(resolution.text ?? '');
  }
}

function append(out: string[], lines: readonly string[]): void {
  if (!lines.length) return;
  if (out.length) {
    const last = out[out.length - 1];
    if (!last.endsWith('\n')) out[out.length - 1] = `${last}\n`;
  }
  out.push(...lines);
}

export function applyResolutions(chunks: readonly MergeChunk[], resolutions: readonly (Resolution | null | undefined)[]): { text: string; unresolved: number } {
  const out: string[] = [];
  let conflict = 0;
  let unresolved = 0;
  for (const chunk of chunks) {
    if (chunk.kind === 'stable') {
      append(out, chunk.lines);
      continue;
    }
    const resolution = resolutions[conflict];
    conflict += 1;
    if (!resolution) {
      unresolved += 1;
      continue;
    }
    append(out, resolvedLines(chunk, resolution));
  }
  return { text: out.join(''), unresolved };
}

function ensureEol(lines: readonly string[]): string[] {
  if (!lines.length) return [];
  const copy = [...lines];
  const last = copy[copy.length - 1];
  if (!last.endsWith('\n')) copy[copy.length - 1] = `${last}\n`;
  return copy;
}

export function withMarkers(chunks: readonly MergeChunk[], labels: { ours: string; theirs: string }, resolutions: readonly (Resolution | null | undefined)[] = []): string {
  const out: string[] = [];
  let conflict = 0;
  for (const chunk of chunks) {
    if (chunk.kind === 'stable') {
      append(out, chunk.lines);
      continue;
    }
    const resolution = resolutions[conflict];
    conflict += 1;
    if (resolution) {
      append(out, resolvedLines(chunk, resolution));
      continue;
    }
    append(out, [`<<<<<<< ${labels.ours}\n`, ...ensureEol(chunk.ours), '=======\n', ...ensureEol(chunk.theirs), `>>>>>>> ${labels.theirs}\n`]);
  }
  return out.join('');
}

export function withEol(text: string, chunk: Extract<MergeChunk, { kind: 'conflict' }>): string {
  const last = [...chunk.ours, ...chunk.theirs].pop();
  return text && !text.endsWith('\n') && (last === undefined || last.endsWith('\n')) ? `${text}\n` : text;
}

export function markerLines(text: string): number[] {
  const hits: number[] = [];
  let open = false;
  splitLines(text).forEach((line, index) => {
    if (/^<{7}(\s|$)/.test(line)) {
      open = true;
      hits.push(index + 1);
    } else if (/^>{7}(\s|$)/.test(line)) {
      open = false;
      hits.push(index + 1);
    } else if (open && /^(={7}|\|{7})(\s|$)/.test(line)) hits.push(index + 1);
  });
  return hits;
}

export function markerBlocks(text: string): number {
  return splitLines(text).filter((line) => /^<{7}(\s|$)/.test(line)).length;
}

export interface UnifiedRow {
  kind: DiffKind | 'skip';
  oldNo: number | null;
  newNo: number | null;
  text: string;
  count: number;
}

export function unifiedRows(before: string, after: string, context = 3): UnifiedRow[] {
  const ops = diffLines(splitLines(before), splitLines(after));
  const rows: UnifiedRow[] = [];
  ops.forEach((op, index) => {
    if (op.kind === 'delete') {
      op.lines.forEach((line, offset) => rows.push({ kind: 'delete', oldNo: op.a + offset + 1, newNo: null, text: lineText(line), count: 1 }));
      return;
    }
    if (op.kind === 'insert') {
      op.lines.forEach((line, offset) => rows.push({ kind: 'insert', oldNo: null, newNo: op.b + offset + 1, text: lineText(line), count: 1 }));
      return;
    }
    const head = index === 0 ? 0 : context;
    const tail = index === ops.length - 1 ? 0 : context;
    const equal = (offset: number) => rows.push({ kind: 'equal', oldNo: op.a + offset + 1, newNo: op.b + offset + 1, text: lineText(op.lines[offset]), count: 1 });
    if (op.lines.length <= head + tail + 1) {
      op.lines.forEach((_, offset) => equal(offset));
      return;
    }
    for (let offset = 0; offset < head; offset += 1) equal(offset);
    rows.push({ kind: 'skip', oldNo: null, newNo: null, text: '', count: op.lines.length - head - tail });
    for (let offset = op.lines.length - tail; offset < op.lines.length; offset += 1) equal(offset);
  });
  return rows;
}
