import { inflateRawSync } from 'node:zlib';

export const OFFICE_TYPES = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
} as const;
export type OfficeKind = keyof typeof OFFICE_TYPES;

const ENTRY_MAX = 60_000_000;
const TEXT_MAX = 10_000_000;
const ENTRIES_MAX = 20_000;

export class OfficeError extends Error {
  constructor(readonly reason: 'locked' | 'broken' | 'large') {
    super(reason);
    this.name = 'OfficeError';
  }
}

interface Entry {
  method: number;
  locked: boolean;
  packed: number;
  size: number;
  offset: number;
}

function directory(data: Buffer): Map<string, Entry> {
  let end = -1;
  for (let at = data.length - 22; at >= Math.max(0, data.length - 65_557); at -= 1) {
    if (data.readUInt32LE(at) === 0x06054b50) {
      end = at;
      break;
    }
  }
  if (end < 0) throw new OfficeError('broken');
  const count = data.readUInt16LE(end + 10);
  let at = data.readUInt32LE(end + 16);
  if (count > ENTRIES_MAX) throw new OfficeError('large');
  const entries = new Map<string, Entry>();
  for (let index = 0; index < count; index += 1) {
    if (at + 46 > data.length || data.readUInt32LE(at) !== 0x02014b50) throw new OfficeError('broken');
    const nameLength = data.readUInt16LE(at + 28);
    const name = data.toString('utf8', at + 46, at + 46 + nameLength);
    entries.set(name, {
      locked: (data.readUInt16LE(at + 8) & 1) === 1,
      method: data.readUInt16LE(at + 10),
      packed: data.readUInt32LE(at + 20),
      size: data.readUInt32LE(at + 24),
      offset: data.readUInt32LE(at + 42),
    });
    at += 46 + nameLength + data.readUInt16LE(at + 30) + data.readUInt16LE(at + 32);
  }
  return entries;
}

class Archive {
  private readonly entries: Map<string, Entry>;
  private spent = 0;

  constructor(private readonly data: Buffer) {
    try {
      this.entries = directory(data);
    } catch (error) {
      throw error instanceof OfficeError ? error : new OfficeError('broken');
    }
  }

  names(): string[] {
    return [...this.entries.keys()];
  }

  sizes(): { name: string; size: number }[] {
    return [...this.entries].filter(([name]) => !name.endsWith('/')).map(([name, entry]) => ({ name, size: entry.size }));
  }

  read(name: string): string | null {
    const entry = this.entries.get(name);
    if (!entry) return null;
    if (entry.locked) throw new OfficeError('locked');
    if (entry.size > ENTRY_MAX || this.spent + entry.size > ENTRY_MAX * 2) throw new OfficeError('large');
    try {
      const at = entry.offset;
      if (this.data.readUInt32LE(at) !== 0x04034b50) throw new OfficeError('broken');
      const start = at + 30 + this.data.readUInt16LE(at + 26) + this.data.readUInt16LE(at + 28);
      const body = this.data.subarray(start, start + entry.packed);
      const out = entry.method === 0 ? body : inflateRawSync(body, { maxOutputLength: ENTRY_MAX });
      this.spent += out.length;
      return out.toString('utf8');
    } catch (error) {
      if (error instanceof OfficeError) throw error;
      throw new OfficeError((error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE' ? 'large' : 'broken');
    }
  }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function plain(text: string): string {
  return text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex: string | undefined, dec: string | undefined, name: string | undefined) => {
    const code = hex ? parseInt(hex, 16) : dec ? Number(dec) : null;
    if (code !== null) return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    return ENTITIES[name ?? ''] ?? all;
  });
}

const attribute = (attributes: string, name: string) => {
  const found = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attributes);
  return found ? plain(found[1]) : null;
};

function* tokens(xml: string): Generator<{ tag: string; open: boolean; close: boolean; attributes: string; text: string }> {
  for (const match of xml.matchAll(/<(\/?)([\w:]+)((?:\s[^>]*?)?)(\/?)>|([^<]+)/g)) {
    yield { tag: match[2] ?? '', open: !match[1] && Boolean(match[2]), close: Boolean(match[1]) || Boolean(match[4]), attributes: match[3] ?? '', text: match[5] ?? '' };
  }
}

function wordText(xml: string): string {
  const out: string[] = [];
  let line = '';
  let prefix = '';
  let reading = false;
  let cells: string[] | null = null;
  let cell = '';
  let rows = 0;
  for (const token of tokens(xml)) {
    if (token.text) {
      if (reading) line += plain(token.text);
      continue;
    }
    switch (token.tag) {
      case 'w:t':
        reading = token.open && !token.close;
        break;
      case 'w:tab':
        if (token.open) line += '\t';
        break;
      case 'w:br':
      case 'w:cr':
        if (token.open) line += '\n';
        break;
      case 'w:pStyle': {
        const level = /^(?:heading|balk|berschrift|titre)\s*([1-6])$/i.exec((attribute(token.attributes, 'w:val') ?? '').replace(/^[^\w]+/, ''));
        if (level) prefix = `${'#'.repeat(Number(level[1]))} `;
        break;
      }
      case 'w:numPr':
        if (token.open && !prefix) prefix = '- ';
        break;
      case 'w:p':
        if (token.close) {
          if (cells) cell += `${cell ? ' ' : ''}${line.trim()}`;
          else if (line.trim()) out.push(`${prefix}${line.trimEnd()}`);
          else if (out.length && out[out.length - 1] !== '') out.push('');
          line = '';
          prefix = '';
        }
        break;
      case 'w:tbl':
        rows = 0;
        if (token.close) out.push('');
        break;
      case 'w:tr':
        if (token.open && !token.close) cells = [];
        else if (cells) {
          out.push(`| ${cells.map((item) => item.replace(/\|/g, '\\|').replace(/\n/g, ' ')).join(' | ')} |`);
          if (rows === 0) out.push(`|${cells.map(() => ' --- ').join('|')}|`);
          rows += 1;
          cells = null;
        }
        break;
      case 'w:tc':
        if (token.close && cells) {
          cells.push(cell);
          cell = '';
        }
        break;
    }
  }
  return out.join('\n').trim();
}

function slideText(xml: string): string {
  const out: string[] = [];
  let line = '';
  let reading = false;
  for (const token of tokens(xml)) {
    if (token.text) {
      if (reading) line += plain(token.text);
    } else if (token.tag === 'a:t') reading = token.open && !token.close;
    else if (token.tag === 'a:br' && token.open) line += '\n';
    else if (token.tag === 'a:p' && token.close) {
      if (line.trim()) out.push(line.trim());
      line = '';
    }
  }
  return out.join('\n');
}

function sharedStrings(xml: string | null): string[] {
  if (!xml) return [];
  return [...xml.matchAll(/<si(?:\s[^>]*)?>([\s\S]*?)<\/si>|<si\s*\/>/g)].map((match) =>
    [...(match[1] ?? '').replace(/<rPh[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((part) => plain(part[1])).join(''),
  );
}

const DATE_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);

function dateStyles(xml: string | null): Set<number> {
  const out = new Set<number>();
  if (!xml) return out;
  const custom = new Set(
    [...xml.matchAll(/<numFmt\s([^>]*)\/?>/g)]
      .filter((match) => /[ymdhs]/i.test((attribute(match[1], 'formatCode') ?? '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, '')))
      .map((match) => Number(attribute(match[1], 'numFmtId'))),
  );
  const block = /<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml)?.[1] ?? '';
  [...block.matchAll(/<xf\s([^>]*?)\/?>/g)].forEach((match, index) => {
    const id = Number(attribute(match[1], 'numFmtId'));
    if (DATE_IDS.has(id) || custom.has(id)) out.add(index);
  });
  return out;
}

function dateText(serial: number): string {
  const at = new Date(Math.round((serial - 25_569) * 86_400_000));
  if (Number.isNaN(at.getTime())) return String(serial);
  const iso = at.toISOString();
  if (serial < 1) return iso.slice(11, 19);
  return Number.isInteger(serial) ? iso.slice(0, 10) : `${iso.slice(0, 10)} ${iso.slice(11, 19)}`;
}

function columnOf(reference: string): number {
  let value = 0;
  for (const letter of reference.replace(/\d+$/, '')) value = value * 26 + (letter.charCodeAt(0) - 64);
  return value - 1;
}

const csvCell = (value: string) => (/[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

function* sheetRows(xml: string, strings: readonly string[], dates: ReadonlySet<number>): Generator<string[]> {
  for (const match of xml.matchAll(/<row(?:\s[^>]*)?>([\s\S]*?)<\/row>/g)) {
    const cells: string[] = [];
    for (const cell of match[1].matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const column = Math.min(500, Math.max(0, columnOf(attribute(cell[1], 'r') ?? 'A')));
      const type = attribute(cell[1], 't') ?? 'n';
      const raw = plain(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(cell[2] ?? '')?.[1] ?? '');
      let value = raw;
      if (type === 's') value = strings[Number(raw)] ?? '';
      else if (type === 'inlineStr') value = [...(cell[2] ?? '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((part) => plain(part[1])).join('');
      else if (type === 'b') value = raw === '1' ? 'TRUE' : 'FALSE';
      else if (type === 'n' && raw && dates.has(Number(attribute(cell[1], 's') ?? -1))) value = dateText(Number(raw));
      const formula = raw ? undefined : /<f(?:\s[^>]*)?>([\s\S]*?)<\/f>/.exec(cell[2] ?? '')?.[1];
      if (formula) value = `=${plain(formula)}`;
      while (cells.length < column) cells.push('');
      cells[column] = value;
    }
    if (cells.some((value) => value !== '')) yield Array.from(cells, (value) => value ?? '');
  }
}

function sheetText(xml: string, strings: readonly string[], dates: ReadonlySet<number>, room: number): string {
  const lines: string[] = [];
  let used = 0;
  let row = 0;
  for (const cells of sheetRows(xml, strings, dates)) {
    const line = cells.map(csvCell).join(',');
    used += line.length + 1;
    if (used > room) {
      lines.push(`(cut after ${row} rows)`);
      break;
    }
    lines.push(line);
    row += 1;
  }
  return lines.join('\n');
}

function* sheetsOf(archive: Archive): Generator<{ name: string; xml: string }> {
  const book = archive.read('xl/workbook.xml') ?? '';
  const targets = new Map([...(archive.read('xl/_rels/workbook.xml.rels') ?? '').matchAll(/<Relationship\s([^>]*?)\/?>/g)].map((match) => [attribute(match[1], 'Id'), attribute(match[1], 'Target')]));
  for (const match of [...book.matchAll(/<sheet\s([^>]*?)\/?>/g)].slice(0, 60)) {
    const target = targets.get(attribute(match[1], 'r:id'));
    const xml = target ? archive.read(target.startsWith('/') ? target.slice(1) : `xl/${target}`) : null;
    if (xml) yield { name: attribute(match[1], 'name') ?? 'Sheet', xml };
  }
}

function workbookText(archive: Archive): string {
  const strings = sharedStrings(archive.read('xl/sharedStrings.xml'));
  const dates = dateStyles(archive.read('xl/styles.xml'));
  const out: string[] = [];
  let room = TEXT_MAX;
  for (const { name, xml } of sheetsOf(archive)) {
    const text = sheetText(xml, strings, dates, room);
    room -= text.length;
    out.push(`## ${name}\n\n${text ? `\`\`\`csv\n${text.replace(/```/g, "'''")}\n\`\`\`` : '(empty)'}`);
    if (room <= 0) break;
  }
  return out.join('\n\n');
}

/** The filled rows of every sheet of a workbook, as the texts a reader sees in the cells. */
export function workbookRows(data: Buffer, most = 20_000): { name: string; rows: string[][] }[] {
  const archive = new Archive(data);
  const strings = sharedStrings(archive.read('xl/sharedStrings.xml'));
  const dates = dateStyles(archive.read('xl/styles.xml'));
  return [...sheetsOf(archive)].map(({ name, xml }) => {
    const rows: string[][] = [];
    for (const cells of sheetRows(xml, strings, dates)) {
      rows.push(cells);
      if (rows.length >= most) break;
    }
    return { name, rows };
  });
}

/** The files in a ZIP archive with their sizes, without unpacking any of them. */
export function archiveFiles(data: Buffer): { name: string; size: number }[] {
  try {
    return new Archive(data).sizes();
  } catch {
    return [];
  }
}

export function officeKind(data: Buffer): OfficeKind | null {
  let names: string[];
  try {
    names = new Archive(data).names();
  } catch {
    return null;
  }
  if (names.includes('word/document.xml')) return 'docx';
  if (names.includes('xl/workbook.xml')) return 'xlsx';
  if (names.includes('ppt/presentation.xml')) return 'pptx';
  return null;
}

export function officeText(data: Buffer, kind: OfficeKind): string {
  const archive = new Archive(data);
  if (kind === 'docx') return wordText(archive.read('word/document.xml') ?? '').slice(0, TEXT_MAX);
  if (kind === 'xlsx') return workbookText(archive).slice(0, TEXT_MAX);
  return archive
    .names()
    .map((name) => ({ name, number: Number(/^ppt\/slides\/slide(\d+)\.xml$/.exec(name)?.[1] ?? 0) }))
    .filter((slide) => slide.number > 0)
    .sort((a, b) => a.number - b.number)
    .map((slide) => `## Slide ${slide.number}\n\n${slideText(archive.read(slide.name) ?? '') || '(no text)'}`)
    .join('\n\n')
    .slice(0, TEXT_MAX);
}
