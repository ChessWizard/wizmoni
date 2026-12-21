export function cosine(a: readonly number[], b: readonly number[]): number {
  const length = Math.min(a.length, b.length);
  let dot = 0;
  let left = 0;
  let right = 0;
  for (let index = 0; index < length; index += 1) {
    dot += a[index] * b[index];
    left += a[index] * a[index];
    right += b[index] * b[index];
  }
  if (!left || !right) return 0;
  return dot / Math.sqrt(left * right);
}

export function normalize(vector: readonly number[]): number[] {
  let sum = 0;
  for (const value of vector) sum += value * value;
  const norm = Math.sqrt(sum);
  return norm ? vector.map((value) => value / norm) : [...vector];
}

export const RRF_K = 60;

export function fuse<T>(lists: readonly (readonly T[])[], keyOf: (item: T) => string, weights: readonly number[] = []): { item: T; score: number }[] {
  const scores = new Map<string, { item: T; score: number }>();
  lists.forEach((list, which) => {
    const weight = weights[which] ?? 1;
    list.forEach((item, rank) => {
      const key = keyOf(item);
      const entry = scores.get(key) ?? { item, score: 0 };
      entry.score += weight / (RRF_K + rank + 1);
      scores.set(key, entry);
    });
  });
  return [...scores.values()].sort((a, b) => b.score - a.score);
}

const STOP = new Set(['the', 'and', 'for', 'with', 'how', 'what', 'can', 'are', 'you', 'do', 'does', 'my', 'is', 'to', 'of', 'in', 'on', 'it', 'an', 'or', 'bir', 'için', 'nasıl', 'nedir', 've', 'ile', 'bu', 'da', 'de', 'mi', 'mı', 'mu', 'mü', 'ne', 'ben', 'sen']);

const LETTER = /[\p{L}\p{N}]/u;

function matchesAt(body: string, at: number, term: string): boolean {
  if (at > 0 && LETTER.test(body[at - 1])) return false;
  if (term.length > 3) return true;
  const after = body[at + term.length];
  return after === undefined || !LETTER.test(after);
}

export function terms(text: string): string[] {
  return [...new Set(text.toLocaleLowerCase().normalize('NFKC').split(/[^\p{L}\p{N}]+/u).filter((term) => term.length > 1 && !STOP.has(term)))];
}

export function lexicalScore(query: readonly string[], text: string, title = ''): number {
  if (!query.length) return 0;
  const body = text.toLocaleLowerCase();
  const head = title.toLocaleLowerCase();
  let score = 0;
  const count = (text: string, term: string, cap: number) => {
    let from = 0;
    let hits = 0;
    while (hits < cap) {
      const at = text.indexOf(term, from);
      if (at < 0) break;
      if (matchesAt(text, at, term)) hits += 1;
      from = at + term.length;
    }
    return hits;
  };
  for (const term of query) {
    if (count(head, term, 1)) score += 3;
    score += count(body, term, 5);
  }
  return score;
}

export function excerpt(text: string, query: readonly string[], size = 280): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= size) return flat;
  const lower = flat.toLocaleLowerCase();
  const at = query.map((term) => lower.indexOf(term)).filter((index) => index >= 0).sort((a, b) => a - b)[0] ?? 0;
  const start = Math.max(0, at - Math.floor(size / 3));
  const end = Math.min(flat.length, start + size);
  return `${start > 0 ? '…' : ''}${flat.slice(start, end).trim()}${end < flat.length ? '…' : ''}`;
}
