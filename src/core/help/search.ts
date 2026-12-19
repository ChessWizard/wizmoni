const FOLD: Record<string, string> = { ı: 'i', İ: 'i', I: 'i', ş: 's', Ş: 's', ğ: 'g', Ğ: 'g', ü: 'u', Ü: 'u', ö: 'o', Ö: 'o', ç: 'c', Ç: 'c' };

function foldChar(char: string): string {
  const mapped = FOLD[char];
  if (mapped) return mapped;
  const plain = char.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return plain.length === 1 ? plain : (char.toLowerCase()[0] ?? char);
}

export function fold(text: string): string {
  let out = '';
  for (const char of text) out += char.length === 1 ? foldChar(char) : ' '.repeat(char.length);
  return out;
}

export function searchTerms(query: string): string[] {
  const words = fold(query.slice(0, 200))
    .split(/[^a-z0-9_.#-]+/)
    .map((word) => word.replace(/^[.#-]+|[.#-]+$/g, ''))
    .filter((word) => word.length >= 2);
  return [...new Set(words)].slice(0, 8);
}

export interface Searchable {
  title: string;
  summary: string | null;
  tags: readonly string[];
  codes: readonly string[];
  text: string;
}

function count(haystack: string, needle: string, limit: number): number {
  let found = 0;
  let from = 0;
  while (found < limit) {
    const at = haystack.indexOf(needle, from);
    if (at < 0) break;
    found += 1;
    from = at + needle.length;
  }
  return found;
}

function wordMatch(haystack: string, term: string): boolean {
  return new RegExp(`(^|[^a-z0-9_])${term.replace(/[.#-]/g, '\\$&')}($|[^a-z0-9_])`).test(haystack);
}

export function scoreOf(page: Searchable, terms: readonly string[]): number {
  if (!terms.length) return 0;
  const title = fold(page.title);
  const summary = fold(page.summary ?? '');
  const tags = page.tags.map(fold);
  const codes = page.codes.map(fold);
  const text = fold(page.text);
  let score = 0;
  let matched = 0;
  for (const term of terms) {
    let part = 0;
    if (codes.includes(term)) part += 40;
    if (title.includes(term)) part += wordMatch(title, term) ? 16 : 10;
    if (tags.some((tag) => tag === term)) part += 10;
    else if (tags.some((tag) => tag.includes(term))) part += 5;
    if (summary.includes(term)) part += 4;
    part += count(text, term, 6);
    if (part) matched += 1;
    score += part;
  }
  if (!matched) return 0;
  return Math.round(score * (matched / terms.length) ** 2 * 100) / 100;
}

export function snippetOf(text: string, terms: readonly string[], length = 200): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (!flat) return '';
  const folded = fold(flat);
  const hits = terms.map((term) => folded.indexOf(term)).filter((at) => at >= 0);
  const at = hits.length ? Math.min(...hits) : 0;
  let start = Math.max(0, at - Math.floor(length / 3));
  if (start > 0) {
    const space = flat.indexOf(' ', start);
    start = space >= 0 && space < at ? space + 1 : start;
  }
  let end = Math.min(flat.length, start + length);
  if (end < flat.length) {
    const space = flat.lastIndexOf(' ', end);
    end = space > start + length / 2 ? space : end;
  }
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`;
}

export function highlight(text: string, terms: readonly string[]): { text: string; hit: boolean }[] {
  if (!terms.length || !text) return [{ text, hit: false }];
  const folded = fold(text);
  const marks = new Array<boolean>(text.length).fill(false);
  for (const term of terms) {
    let from = 0;
    while (from < folded.length) {
      const at = folded.indexOf(term, from);
      if (at < 0) break;
      for (let index = at; index < at + term.length; index += 1) marks[index] = true;
      from = at + term.length;
    }
  }
  const parts: { text: string; hit: boolean }[] = [];
  for (let index = 0; index < text.length; index += 1) {
    const last = parts[parts.length - 1];
    if (last && last.hit === marks[index]) last.text += text[index];
    else parts.push({ text: text[index], hit: marks[index] });
  }
  return parts;
}
