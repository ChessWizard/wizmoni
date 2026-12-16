export interface Part {
  text: string;
  hit: boolean;
}

export function searchWords(query: string): string[] {
  const words = query.normalize('NFC').slice(0, 120).split(/\s+/).filter(Boolean);
  const seen = new Map<string, string>();
  for (const word of words) if (!seen.has(word.toLowerCase())) seen.set(word.toLowerCase(), word.slice(0, 64));
  return [...seen.values()].slice(0, 5);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function highlightParts(text: string, words: readonly string[]): Part[] {
  const usable = words.filter(Boolean);
  if (!text || !usable.length) return [{ text, hit: false }];
  const pattern = new RegExp([...usable].sort((a, b) => b.length - a.length).map(escapeRegExp).join('|'), 'giu');
  const parts: Part[] = [];
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    if (!match[0]) continue;
    if (start > last) parts.push({ text: text.slice(last, start), hit: false });
    parts.push({ text: match[0], hit: true });
    last = start + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), hit: false });
  return parts.length ? parts : [{ text, hit: false }];
}
