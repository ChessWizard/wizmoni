import { CLAUDE_PARTS_MAX, CLAUDE_TEXT_MAX } from '../claude/limits';
import { maskConfig } from '../proxies/config';

export const FILE_KINDS = ['image', 'pdf', 'text', 'office', 'media', 'archive', 'other'] as const;
export type FileKind = (typeof FILE_KINDS)[number];

export const FILE_ORIGINS = ['person', 'claude', 'contact', 'sandbox'] as const;
export type FileOrigin = (typeof FILE_ORIGINS)[number];

export interface FileView {
  id: string;
  name: string;
  kind: FileKind;
  mediaType: string;
  size: number;
  width: number | null;
  height: number | null;
  pages?: number | null;
  origin: FileOrigin;
  masked: number;
}

export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];

export const FILE_LIMITS = {
  perMessage: CLAUDE_PARTS_MAX,
  parts: CLAUDE_PARTS_MAX,
  image: 7_500_000,
  pdf: 90_000_000,
  text: 10_000_000,
  office: 90_000_000,
  message: 90_000_000,
  cli: 22_000_000,
  side: 8_000,
  waiting: 2 * CLAUDE_PARTS_MAX,
  waitingBytes: 360_000_000,
} as const;

export const TEXT_SENT_MAX = CLAUDE_TEXT_MAX;

export const IMAGE_EDGE = 2_576;
export const NAME_MAX = 120;

export const TEXT_ACCEPT = '.md,.markdown,.txt,.log,.csv,.tsv,.json,.jsonl,.yaml,.yml,.xml,.html,.css,.svg,.sql,.sh,.ts,.tsx,.js,.jsx,.py,.go,.rb,.rs,.java,.kt,.cs,.php,.swift,.c,.h,.cpp,.toml,.ini,.conf,.properties,.tf,.hcl,.proto,.graphql,.diff,.patch';
export const FILE_ACCEPT = `${IMAGE_TYPES.join(',')},image/heic,image/heif,application/pdf,text/*,${TEXT_ACCEPT},.docx,.xlsx,.pptx`;

const LANGUAGE: Record<string, string> = {
  md: 'markdown',
  markdown: 'markdown',
  csv: 'csv',
  tsv: 'tsv',
  json: 'json',
  jsonl: 'json',
  ndjson: 'json',
  yaml: 'yaml',
  yml: 'yaml',
  xml: 'xml',
  html: 'html',
  htm: 'html',
  svg: 'svg',
  css: 'css',
  scss: 'css',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  py: 'python',
  go: 'go',
  rb: 'ruby',
  rs: 'rust',
  java: 'java',
  kt: 'kotlin',
  cs: 'csharp',
  php: 'php',
  swift: 'swift',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  sh: 'bash',
  bash: 'bash',
  zsh: 'bash',
  sql: 'sql',
  toml: 'toml',
  ini: 'ini',
  conf: 'ini',
  cfg: 'ini',
  env: 'ini',
  properties: 'ini',
  tf: 'hcl',
  hcl: 'hcl',
  proto: 'proto',
  graphql: 'graphql',
  diff: 'diff',
  patch: 'diff',
  mmd: 'mermaid',
  mermaid: 'mermaid',
  dockerfile: 'dockerfile',
  makefile: 'makefile',
};

const MEDIA: Record<string, string> = {
  markdown: 'text/markdown',
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  json: 'application/json',
  yaml: 'application/yaml',
  xml: 'application/xml',
  html: 'text/html',
  svg: 'image/svg+xml',
  css: 'text/css',
  javascript: 'text/javascript',
};

const PROSE = new Set(['', 'markdown', 'csv', 'tsv', 'svg', 'mermaid', 'diff']);

export function extensionOf(name: string): string {
  const base = name.toLowerCase().split('/').pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1) : base === 'dockerfile' || base === 'makefile' ? base : dot === 0 ? base.slice(1) : '';
}

export function languageOf(name: string): string {
  return LANGUAGE[extensionOf(name)] ?? '';
}

const SNIPPET: Record<string, string> = { markdown: 'md', javascript: 'js', typescript: 'ts', python: 'py', ruby: 'rb', rust: 'rs', kotlin: 'kt', csharp: 'cs', bash: 'sh', shell: 'sh', console: 'sh', ini: 'conf', hcl: 'tf', dockerfile: 'Dockerfile', makefile: 'Makefile', yaml: 'yaml', text: 'txt', plaintext: 'txt', plpgsql: 'sql', mysql: 'sql', postgresql: 'sql', nginx: 'conf', mermaid: 'mmd' };

/** A file name for a piece of code, from the language its block names. */
export function snippetName(lang: string, base = 'snippet'): string {
  const own = lang.toLowerCase();
  const extension = SNIPPET[own] ?? (Object.hasOwn(LANGUAGE, own) || /^(?:proto|graphql|scala|lua|perl|r|dart|vue|svelte|jsonc|http)$/.test(own) ? own : 'txt');
  return /^[A-Z]/.test(extension) ? extension : `${base}.${extension}`;
}

export function textMedia(name: string): string {
  return MEDIA[languageOf(name)] ?? 'text/plain';
}

export function cleanFileName(name: string, fallback = 'file'): string {
  const base = name
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .split(/[\\/]/)
    .pop()!
    .replace(/[<>:"|?*]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+(?=.)/, (dots) => (dots.length > 1 ? '' : dots));
  if (!base || base === '.') return fallback;
  if (base.length <= NAME_MAX) return base;
  const extension = /\.[A-Za-z0-9]{1,10}$/.exec(base)?.[0] ?? '';
  return `${base.slice(0, NAME_MAX - extension.length - 1)}…${extension}`;
}

const be16 = (bytes: Uint8Array, at: number) => (bytes[at] << 8) | bytes[at + 1];
const le16 = (bytes: Uint8Array, at: number) => bytes[at] | (bytes[at + 1] << 8);
const le24 = (bytes: Uint8Array, at: number) => bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16);
const be32 = (bytes: Uint8Array, at: number) => ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
const ascii = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));

export interface ImageFacts {
  mediaType: ImageType;
  width: number;
  height: number;
}

function jpegSize(bytes: Uint8Array): { width: number; height: number } | null {
  let at = 2;
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) {
      at += 1;
      continue;
    }
    const marker = bytes[at + 1];
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { height: be16(bytes, at + 5), width: be16(bytes, at + 7) };
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      at += 2;
      continue;
    }
    const length = be16(bytes, at + 2);
    if (length < 2) return null;
    at += 2 + length;
  }
  return null;
}

function webpSize(bytes: Uint8Array): { width: number; height: number } | null {
  const chunk = ascii(bytes, 12, 16);
  if (chunk === 'VP8 ') return { width: le16(bytes, 26) & 0x3fff, height: le16(bytes, 28) & 0x3fff };
  if (chunk === 'VP8L') return { width: 1 + (((bytes[22] & 0x3f) << 8) | bytes[21]), height: 1 + (((bytes[24] & 0x0f) << 10) | (bytes[23] << 2) | ((bytes[22] & 0xc0) >> 6)) };
  if (chunk === 'VP8X') return { width: 1 + le24(bytes, 24), height: 1 + le24(bytes, 27) };
  return null;
}

export function readImage(bytes: Uint8Array): ImageFacts | null {
  if (bytes.length < 30) return null;
  const found = ((): { mediaType: ImageType; size: { width: number; height: number } | null } | null => {
    if (be32(bytes, 0) === 0x89504e47 && be32(bytes, 4) === 0x0d0a1a0a) return { mediaType: 'image/png', size: { width: be32(bytes, 16), height: be32(bytes, 20) } };
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { mediaType: 'image/jpeg', size: jpegSize(bytes) };
    if (/^GIF8[79]a$/.test(ascii(bytes, 0, 6))) return { mediaType: 'image/gif', size: { width: le16(bytes, 6), height: le16(bytes, 8) } };
    if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return { mediaType: 'image/webp', size: webpSize(bytes) };
    return null;
  })();
  if (!found?.size || found.size.width < 1 || found.size.height < 1) return null;
  return { mediaType: found.mediaType, ...found.size };
}

export function isPdf(bytes: Uint8Array): boolean {
  return ascii(bytes, 0, Math.min(1_024, bytes.length)).includes('%PDF-');
}

export function isZip(bytes: Uint8Array): boolean {
  return bytes.length > 4 && be32(bytes, 0) === 0x504b0304;
}

export function pdfLocked(latin: string): boolean {
  return /\/Encrypt\s*(?:\d+\s+\d+\s+R|<<)/.test(latin);
}

function controls(text: string): number {
  let count = 0;
  const sample = text.length > 200_000 ? text.slice(0, 200_000) : text;
  for (let index = 0; index < sample.length; index += 1) {
    const code = sample.charCodeAt(index);
    if (code === 0) return Number.POSITIVE_INFINITY;
    if (code < 32 && code !== 9 && code !== 10 && code !== 13 && code !== 12 && code !== 27) count += 1;
  }
  return sample.length ? count / sample.length : 0;
}

export function decodeText(bytes: Uint8Array): string | null {
  const read = (encoding: string, fatal: boolean) => {
    try {
      return new TextDecoder(encoding, { fatal }).decode(bytes);
    } catch {
      return null;
    }
  };
  if (bytes.length >= 2 && ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))) {
    const wide = read(bytes[0] === 0xff ? 'utf-16le' : 'utf-16be', false);
    return wide !== null && controls(wide) < 0.02 ? wide : null;
  }
  const text = read('utf-8', true) ?? read('windows-1254', false);
  return text !== null && controls(text) < 0.02 ? text : null;
}

const HIDDEN = '•••';
const KEYS = /-----BEGIN ([A-Z ]*PRIVATE KEY(?: BLOCK)?)-----[\s\S]*?(?:-----END \1-----|$)/g;
const TOKENS =
  /\b(?:sk-ant-[\w-]{20,}|sk-(?:proj-)?[A-Za-z0-9_-]{32,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{30,}|glpat-[\w-]{20,}|xox[abeprs]-[\w-]{10,}|xapp-[\w-]{20,}|(?:AKIA|ASIA)[0-9A-Z]{16}|AIza[\w-]{35}|ya29\.[\w-]{20,}|EAA[A-Za-z0-9]{60,}|hf_[A-Za-z0-9]{30,}|npm_[A-Za-z0-9]{30,}|dckr_pat_[\w-]{20,}|SG\.[\w-]{16,}\.[\w-]{16,}|eyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,})/g;
const LOGIN = /\b([a-z][a-z0-9+.-]*:\/\/[^\s/:@"']*:)(?!•••)[^\s/@"']+@/gi;

const seen = (text: string) => text.split(HIDDEN).length - 1;

export function maskSecrets(text: string, name: string): { text: string; count: number } {
  const before = seen(text);
  let out = text.replace(KEYS, HIDDEN).replace(TOKENS, HIDDEN).replace(LOGIN, `$1${HIDDEN}@`);
  if (!PROSE.has(languageOf(name))) out = maskConfig(out);
  return { text: out, count: Math.max(0, seen(out) - before) };
}

export type PreviewKind = 'image' | 'pdf' | 'markdown' | 'svg' | 'html' | 'table' | 'diagram' | 'code' | 'pages' | 'extract' | 'audio' | 'video' | 'listing' | 'none';

const PREVIEW: Record<string, PreviewKind> = {
  'text/markdown': 'markdown',
  'image/svg+xml': 'svg',
  'text/html': 'html',
  'text/csv': 'table',
  'text/tab-separated-values': 'table',
};

/** How the panel shows a file: a made Word file or deck as pages, one from elsewhere as the text in it. */
export function previewOf(file: Pick<FileView, 'kind' | 'name' | 'mediaType'> & { origin?: FileOrigin }): PreviewKind {
  switch (file.kind) {
    case 'text':
      return PREVIEW[file.mediaType] ?? (languageOf(file.name) === 'mermaid' ? 'diagram' : 'code');
    case 'office':
      return file.origin === 'claude' && extensionOf(file.name) !== 'xlsx' ? 'pages' : 'extract';
    case 'media':
      return file.mediaType.startsWith('audio/') ? 'audio' : 'video';
    case 'archive':
      return 'listing';
    case 'other':
      return 'none';
    default:
      return file.kind;
  }
}

export const EXPORT_FORMATS = ['pdf', 'docx', 'pptx', 'xlsx', 'html', 'md', 'csv', 'svg', 'png'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export const isExportFormat = (value: unknown): value is ExportFormat => typeof value === 'string' && (EXPORT_FORMATS as readonly string[]).includes(value);

/** The other formats a file can be downloaded in, besides its own. */
export function otherFormats(file: Pick<FileView, 'kind' | 'name' | 'mediaType'> & { origin?: FileOrigin }): ExportFormat[] {
  const own = extensionOf(file.name);
  const all = ((): ExportFormat[] => {
    if (file.kind === 'text') {
      const shown = previewOf(file);
      if (shown === 'markdown') return ['pdf', 'docx', 'html'];
      return shown === 'table' ? ['xlsx'] : shown === 'svg' ? ['png'] : shown === 'diagram' ? ['png', 'svg'] : [];
    }
    if (file.origin !== 'claude') return [];
    if (own === 'pptx') return ['pdf', 'md'];
    if (own === 'xlsx') return ['pdf'];
    return own === 'png' ? ['svg'] : own === 'docx' || own === 'pdf' ? ['pdf', 'docx', 'html', 'md'] : [];
  })();
  return all.filter((format) => format !== own);
}

export function isOffice(name: string): boolean {
  return ['docx', 'xlsx', 'pptx'].includes(extensionOf(name));
}

export function downloadName(file: Pick<FileView, 'name' | 'kind'>): string {
  return file.kind === 'text' && isOffice(file.name) ? `${file.name}.md` : file.name;
}

export function parseTable(text: string, separator: ',' | ';' | '\t' = ','): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && !cell) quoted = true;
    else if (char === separator) {
      row.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      row.push(cell);
      if (row.some((item) => item !== '')) rows.push(row);
      row = [];
      cell = '';
    } else cell += char;
  }
  row.push(cell);
  if (row.some((item) => item !== '')) rows.push(row);
  return rows;
}

export function tableSeparator(text: string, name = ''): ',' | ';' | '\t' {
  if (extensionOf(name) === 'tsv') return '\t';
  const line = text.slice(0, 4_000).split(/\r?\n/)[0] ?? '';
  const count = (mark: string) => line.split(mark).length;
  if (count('\t') > count(',') && count('\t') > count(';')) return '\t';
  return count(';') > count(',') ? ';' : ',';
}
