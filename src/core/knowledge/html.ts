export interface PageDocument {
  title: string;
  language: string | null;
  canonical: string | null;
  noindex: boolean;
  markdown: string;
  links: string[];
}

type Token = { type: 'open'; name: string; attrs: Record<string, string>; selfClosing: boolean } | { type: 'close'; name: string } | { type: 'text'; text: string };

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const RAW = new Set(['script', 'style', 'title', 'textarea', 'noscript', 'xmp']);
const DROPPED = new Set(['title', 'script', 'style', 'noscript', 'svg', 'math', 'template', 'iframe', 'nav', 'footer', 'aside', 'form', 'head', 'button', 'select', 'textarea', 'canvas', 'object', 'audio', 'video', 'dialog']);
const DROPPED_ROLES = new Set(['navigation', 'contentinfo', 'complementary', 'search', 'banner', 'dialog']);
const BLOCKS = new Set(['p', 'div', 'section', 'article', 'main', 'header', 'blockquote', 'figure', 'figcaption', 'dl', 'address', 'details', 'summary', 'center', 'hgroup', 'body', 'caption']);
const LINES = new Set(['dt', 'dd', 'legend']);

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  copy: '©',
  reg: '®',
  trade: '™',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  lsquo: '‘',
  rsquo: '’',
  sbquo: '‚',
  ldquo: '“',
  rdquo: '”',
  bdquo: '„',
  laquo: '«',
  raquo: '»',
  bull: '•',
  middot: '·',
  euro: '€',
  pound: '£',
  yen: '¥',
  cent: '¢',
  deg: '°',
  times: '×',
  divide: '÷',
  plusmn: '±',
  para: '¶',
  sect: '§',
  larr: '←',
  rarr: '→',
  uarr: '↑',
  darr: '↓',
  harr: '↔',
  check: '✓',
  shy: '',
  zwj: '',
  zwnj: '',
  thinsp: ' ',
  ensp: ' ',
  emsp: ' ',
};

export function decodeEntities(text: string): string {
  if (!text.includes('&')) return text;
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);?/gi, (match, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return '\uFFFD';
      return String.fromCodePoint(code);
    }
    const named = NAMED[body] ?? NAMED[body.toLowerCase()];
    return named === undefined ? match : named;
  });
}

const TAG = /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<![^>]*>|<\?[^>]*>|<\/\s*([a-zA-Z][\w:-]*)[^>]*>|<([a-zA-Z][\w:-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>/g;
const ATTR = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function attributes(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const match of raw.matchAll(ATTR)) {
    const name = match[1].toLowerCase();
    if (!(name in out)) out[name] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return out;
}

export function tokenize(html: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  TAG.lastIndex = 0;
  while (at < html.length) {
    TAG.lastIndex = at;
    const match = TAG.exec(html);
    if (!match) {
      tokens.push({ type: 'text', text: html.slice(at) });
      break;
    }
    if (match.index > at) tokens.push({ type: 'text', text: html.slice(at, match.index) });
    at = match.index + match[0].length;
    if (match[1]) {
      tokens.push({ type: 'close', name: match[1].toLowerCase() });
      continue;
    }
    if (!match[2]) continue;
    const name = match[2].toLowerCase();
    const selfClosing = match[4] === '/' || VOID.has(name);
    tokens.push({ type: 'open', name, attrs: attributes(match[3] ?? ''), selfClosing });
    if (RAW.has(name) && !selfClosing) {
      const end = html.slice(at).search(new RegExp(`</${name}\\s*>`, 'i'));
      const stop = end < 0 ? html.length : at + end;
      tokens.push({ type: 'text', text: html.slice(at, stop) });
      tokens.push({ type: 'close', name });
      at = end < 0 ? html.length : html.indexOf('>', stop) + 1;
    }
  }
  return tokens;
}

export function pageUrl(raw: string, base?: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  try {
    const url = base ? new URL(value, base) : new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.username || url.password) return null;
    url.hash = '';
    return url.href;
  } catch {
    return null;
  }
}

function primaryLanguage(value: string | undefined): string | null {
  const code = value?.trim().toLowerCase().split(/[-_]/)[0] ?? '';
  return /^[a-z]{2,3}$/.test(code) ? code : null;
}

function collapse(text: string): string {
  return text.replace(/[\s\u00a0]+/g, ' ');
}

function hidden(attrs: Record<string, string>): boolean {
  if ('hidden' in attrs) return true;
  if (attrs['aria-hidden'] === 'true') return true;
  if (DROPPED_ROLES.has((attrs.role ?? '').toLowerCase())) return true;
  return /display\s*:\s*none|visibility\s*:\s*hidden/i.test(attrs.style ?? '');
}

class Writer {
  private parts: string[] = [];

  private tail(): string {
    for (let index = this.parts.length - 1; index >= 0; index -= 1) if (this.parts[index]) return this.parts[index];
    return '';
  }

  private ending(): string {
    let out = '';
    for (let index = this.parts.length - 1; index >= 0 && out.length < 2; index -= 1) out = this.parts[index] + out;
    return out.slice(-2);
  }

  raw(text: string): void {
    if (text) this.parts.push(text);
  }

  undo(text: string): boolean {
    if (this.parts.at(-1) !== text) return false;
    this.parts.pop();
    return true;
  }

  text(text: string): void {
    const flat = collapse(text);
    if (!flat) return;
    const last = this.tail();
    const trimmed = !last || /[\n ]$/.test(last) ? flat.replace(/^ /, '') : flat;
    if (trimmed) this.parts.push(trimmed);
  }

  line(): void {
    if (!this.parts.length) return;
    const end = this.ending();
    if (!end.endsWith('\n')) this.parts.push('\n');
  }

  block(): void {
    if (!this.parts.length) return;
    const end = this.ending();
    if (end === '\n\n') return;
    this.parts.push(end.endsWith('\n') ? '\n' : '\n\n');
  }

  result(): string {
    return this.parts
      .join('')
      .split('\n')
      .map((line) => line.replace(/[ \t]+$/, ''))
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }
}

interface Frame {
  name: string;
  dropped: boolean;
  selected: boolean;
}

export function htmlToDocument(html: string, url: string): PageDocument {
  const tokens = tokenize(html);
  let title = '';
  let language: string | null = null;
  let canonical: string | null = null;
  let base = url;
  let noindex = false;
  let nofollow = false;
  let mode: 'main' | 'article' | 'body' = 'body';
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token.type !== 'open') continue;
    if (token.name === 'html' && !language) language = primaryLanguage(token.attrs.lang ?? token.attrs['xml:lang']);
    else if (token.name === 'title' && !title) {
      const next = tokens[index + 1];
      if (next?.type === 'text') title = collapse(decodeEntities(next.text)).trim();
    } else if (token.name === 'base' && token.attrs.href) base = pageUrl(token.attrs.href, url) ?? base;
    else if (token.name === 'link' && (token.attrs.rel ?? '').toLowerCase().split(/\s+/).includes('canonical') && token.attrs.href) canonical = pageUrl(token.attrs.href, url);
    else if (token.name === 'meta') {
      const name = (token.attrs.name ?? '').toLowerCase();
      if (name === 'robots' || name === 'wizmoni') {
        const content = (token.attrs.content ?? '').toLowerCase();
        if (/\b(noindex|none)\b/.test(content)) noindex = true;
        if (/\b(nofollow|none)\b/.test(content)) nofollow = true;
      }
      if (!language && (token.attrs['http-equiv'] ?? '').toLowerCase() === 'content-language') language = primaryLanguage(token.attrs.content);
    } else if (token.name === 'main' || token.attrs.role === 'main') mode = 'main';
    else if (token.name === 'article' && mode === 'body') mode = 'article';
  }

  const links = new Set<string>();
  const writer = new Writer();
  const stack: Frame[] = [];
  let droppedDepth = 0;
  let selectedDepth = 0;
  let preDepth = 0;
  let listDepth = 0;
  let cellIndex = 0;
  let firstHeading = '';
  let headingText: string[] | null = null;

  const emitting = () => droppedDepth === 0 && (mode === 'body' || selectedDepth > 0);

  const closeFrame = (frame: Frame) => {
    if (frame.dropped) droppedDepth -= 1;
    if (frame.selected) selectedDepth -= 1;
    if (!emitting() && !frame.dropped && !frame.selected) return;
    const name = frame.name;
    if (frame.dropped) return;
    if (name === 'pre') {
      preDepth = Math.max(0, preDepth - 1);
      writer.line();
      writer.raw('```');
      writer.block();
    } else if (/^h[1-6]$/.test(name)) {
      if (headingText && !firstHeading) firstHeading = collapse(headingText.join('')).trim();
      headingText = null;
      writer.block();
    } else if (name === 'ul' || name === 'ol') {
      listDepth = Math.max(0, listDepth - 1);
      if (!listDepth) writer.block();
      else writer.line();
    } else if (name === 'li' || LINES.has(name) || name === 'tr') writer.line();
    else if (name === 'code' && !preDepth) {
      if (!writer.undo('`')) writer.raw('`');
    } else if (name === 'table' || BLOCKS.has(name)) writer.block();
  };

  for (const token of tokens) {
    if (token.type === 'text') {
      if (!emitting()) continue;
      const text = decodeEntities(token.text);
      if (headingText) headingText.push(text);
      if (preDepth) writer.raw(text.replace(/\r\n?/g, '\n'));
      else writer.text(text);
      continue;
    }
    if (token.type === 'close') {
      const at = stack.map((frame) => frame.name).lastIndexOf(token.name);
      if (at < 0) continue;
      while (stack.length > at) closeFrame(stack.pop() as Frame);
      continue;
    }
    const { name, attrs } = token;
    if ((name === 'a' || name === 'area') && attrs.href && !nofollow && !(attrs.rel ?? '').toLowerCase().split(/\s+/).includes('nofollow')) {
      const href = pageUrl(attrs.href, base);
      if (href) links.add(href);
    }
    if (token.selfClosing) {
      if (!emitting()) continue;
      if (name === 'br') {
        if (preDepth) writer.raw('\n');
        else writer.line();
      } else if (name === 'hr') writer.block();
      else if (name === 'img' && attrs.alt && !preDepth && droppedDepth === 0) writer.text(` ${attrs.alt} `);
      continue;
    }
    if ((name === 'li' || name === 'p' || name === 'tr' || name === 'td' || name === 'th' || name === 'dt' || name === 'dd') && stack.length) {
      const stops = name === 'li' ? ['ul', 'ol'] : name === 'tr' ? ['table', 'tbody', 'thead', 'tfoot'] : name === 'td' || name === 'th' ? ['tr', 'table'] : name === 'dt' || name === 'dd' ? ['dl'] : ['div', 'section', 'article', 'main', 'body', 'li', 'td', 'th', 'blockquote'];
      const same = name === 'td' || name === 'th' ? ['td', 'th'] : name === 'dt' || name === 'dd' ? ['dt', 'dd'] : [name];
      for (let index = stack.length - 1; index >= 0; index -= 1) {
        if (stops.includes(stack[index].name)) break;
        if (same.includes(stack[index].name)) {
          while (stack.length > index) closeFrame(stack.pop() as Frame);
          break;
        }
      }
    }
    const dropped = DROPPED.has(name) || hidden(attrs);
    const selected = !dropped && ((mode === 'main' && (name === 'main' || attrs.role === 'main')) || (mode === 'article' && name === 'article'));
    stack.push({ name, dropped, selected });
    if (dropped) droppedDepth += 1;
    if (selected) selectedDepth += 1;
    if (!emitting()) continue;
    if (name === 'pre') {
      writer.block();
      writer.raw('```\n');
      preDepth += 1;
    } else if (/^h[1-6]$/.test(name)) {
      writer.block();
      writer.raw(`${'#'.repeat(Number(name[1]))} `);
      headingText = [];
    } else if (name === 'ul' || name === 'ol') {
      if (!listDepth) writer.block();
      else writer.line();
      listDepth += 1;
    } else if (name === 'li') {
      writer.line();
      writer.raw(`${'  '.repeat(Math.max(0, listDepth - 1))}- `);
    } else if (name === 'tr') {
      writer.line();
      cellIndex = 0;
    } else if (name === 'td' || name === 'th') {
      if (cellIndex > 0) writer.raw(' | ');
      cellIndex += 1;
    } else if (name === 'code' && !preDepth) writer.raw('`');
    else if (LINES.has(name)) writer.line();
    else if (name === 'table' || BLOCKS.has(name)) writer.block();
  }
  while (stack.length) closeFrame(stack.pop() as Frame);

  const markdown = writer.result();
  return {
    title: title || firstHeading || titleFromUrl(url),
    language,
    canonical,
    noindex,
    markdown,
    links: [...links],
  };
}

export function titleFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const last = parsed.pathname.split('/').filter(Boolean).at(-1);
    if (!last) return parsed.hostname;
    const name = decodeURIComponent(last).replace(/\.[a-z0-9]{1,8}$/i, '').replace(/[-_]+/g, ' ').trim();
    return name || parsed.hostname;
  } catch {
    return url;
  }
}

export type BodyKind = 'html' | 'markdown' | 'text' | 'json';

export function bodyKind(contentType: string, url: string, body: string): BodyKind | null {
  const type = contentType.toLowerCase().split(';')[0].trim();
  const head = body.slice(0, 512).trimStart().toLowerCase();
  const looksHtml = head.startsWith('<!doctype html') || head.startsWith('<html') || /^<(head|body|main|article)\b/.test(head);
  let path = '';
  try {
    path = new URL(url).pathname.toLowerCase();
  } catch {
    path = '';
  }
  if (type === 'text/html' || type === 'application/xhtml+xml') return 'html';
  if (type === 'text/markdown' || type === 'text/x-markdown' || /\.(md|markdown|mdx)$/.test(path)) return 'markdown';
  if (type === 'application/json' || type.endsWith('+json')) return 'json';
  if (type === 'text/plain' || type === '' || type === 'application/octet-stream') {
    if (looksHtml) return 'html';
    if (/\.(txt|text)$/.test(path) || type === 'text/plain') return 'text';
    return type === '' && body.trim() && !/[\u0000-\u0008]/.test(body.slice(0, 2048)) ? 'text' : null;
  }
  if (type.startsWith('text/') && type !== 'text/css' && type !== 'text/javascript' && type !== 'text/csv') return looksHtml ? 'html' : 'text';
  return null;
}

export function toDocument(body: string, contentType: string, url: string): PageDocument | null {
  const kind = bodyKind(contentType, url, body);
  if (!kind) return null;
  if (kind === 'html') return htmlToDocument(body, url);
  let markdown = body.replace(/\r\n?/g, '\n').trim();
  if (kind === 'json') {
    try {
      markdown = `\`\`\`json\n${JSON.stringify(JSON.parse(markdown), null, 2)}\n\`\`\``;
    } catch {
      markdown = `\`\`\`\n${markdown}\n\`\`\``;
    }
  }
  const heading = kind === 'markdown' ? /^#\s+(.+)$/m.exec(markdown)?.[1]?.trim() : undefined;
  return { title: heading || titleFromUrl(url), language: null, canonical: null, noindex: false, markdown, links: [] };
}

export interface RobotsGroup {
  agents: string[];
  rules: { allow: boolean; path: string }[];
}

export interface RobotsRules {
  groups: RobotsGroup[];
  sitemaps: string[];
}

export const ROBOTS_AGENT = 'wizmoni';

export function parseRobots(text: string): RobotsRules {
  const groups: RobotsGroup[] = [];
  const sitemaps: string[] = [];
  let current: RobotsGroup | null = null;
  let collecting = false;
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n|\r/)) {
    const line = raw.replace(/#.*$/, '').trim();
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === 'user-agent') {
      if (!current || !collecting) {
        current = { agents: [], rules: [] };
        groups.push(current);
        collecting = true;
      }
      if (value) current.agents.push(value.toLowerCase());
    } else if (key === 'allow' || key === 'disallow') {
      collecting = false;
      if (!current) continue;
      if (key === 'disallow' && !value) continue;
      current.rules.push({ allow: key === 'allow', path: value });
    } else if (key === 'sitemap' && value) {
      sitemaps.push(value);
    } else if (key === 'crawl-delay') {
      collecting = false;
    }
  }
  return { groups, sitemaps };
}

function ruleMatches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith('$');
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const source = body
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${source}${anchored ? '$' : ''}`).test(path);
}

export function robotsAllows(rules: RobotsRules, path: string): boolean {
  if (path === '/robots.txt') return true;
  const own = rules.groups.filter((group) => group.agents.some((agent) => agent !== '*' && (agent.includes(ROBOTS_AGENT) || `${ROBOTS_AGENT}-knowledge`.startsWith(agent))));
  const chosen = own.length ? own : rules.groups.filter((group) => group.agents.includes('*'));
  let best: { allow: boolean; length: number } | null = null;
  for (const rule of chosen.flatMap((group) => group.rules)) {
    if (!ruleMatches(rule.path, path)) continue;
    const length = rule.path.length;
    if (!best || length > best.length || (length === best.length && rule.allow && !best.allow)) best = { allow: rule.allow, length };
  }
  return best ? best.allow : true;
}

export function sitemapUrls(xml: string): { pages: string[]; sitemaps: string[] } {
  const locs = (block: string) => [...block.matchAll(/<loc>\s*(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?\s*<\/loc>/gi)].map((match) => decodeEntities(match[1].trim())).filter(Boolean);
  const sitemaps = [...xml.matchAll(/<sitemap\b[^>]*>([\s\S]*?)<\/sitemap>/gi)].flatMap((match) => locs(match[1]));
  const pages = [...xml.matchAll(/<url\b[^>]*>([\s\S]*?)<\/url>/gi)].flatMap((match) => locs(match[1]));
  return { pages: [...new Set(pages)], sitemaps: [...new Set(sitemaps)] };
}
