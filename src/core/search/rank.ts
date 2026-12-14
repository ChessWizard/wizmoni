export const SEARCH_KINDS = ['project', 'resource', 'dashboard', 'view', 'incident', 'finding', 'slo', 'check', 'runbook', 'flow'] as const;
export type SearchKind = (typeof SEARCH_KINDS)[number];

export interface SearchHit {
  kind: SearchKind;
  id: string;
  title: string;
  detail: string | null;
  href: string;
  projectId: string;
  projectName: string;
  severity: 'CRIT' | 'WARN' | 'INFO' | null;
  score: number;
}

export const SEARCH_LIMIT = 40;
export const PER_KIND = 6;
export const QUERY_MAX = 80;

export function fold(text: string): string {
  return text.replace(/İ/g, 'i').replace(/I/g, 'i').toLowerCase().replace(/ı/g, 'i').normalize('NFKD').replace(/[̀-ͯ]/g, '');
}

export function queryTokens(query: string): string[] {
  return fold(query.slice(0, QUERY_MAX))
    .split(/[\s/_.,:;|()[\]{}"'`-]+/)
    .filter(Boolean)
    .slice(0, 6);
}

function subsequence(token: string, text: string): number {
  let at = 0;
  let gaps = 0;
  for (const char of token) {
    const found = text.indexOf(char, at);
    if (found < 0) return 0;
    gaps += found - at;
    at = found + 1;
  }
  return Math.max(1, 12 - Math.min(11, gaps));
}

function tokenScore(token: string, text: string): number {
  if (!token) return 0;
  if (text === token) return 100;
  if (text.startsWith(token)) return 80;
  const index = text.indexOf(token);
  if (index > 0 && /[^a-z0-9]/.test(text[index - 1])) return 65;
  if (index >= 0) return 45;
  return token.length >= 3 ? subsequence(token, text) : 0;
}

export function matchScore(query: string, ...texts: (string | null | undefined)[]): number {
  const tokens = queryTokens(query);
  if (!tokens.length) return 0;
  const folded = texts.filter((text): text is string => Boolean(text)).map(fold);
  if (!folded.length) return 0;
  let total = 0;
  for (const token of tokens) {
    let best = 0;
    for (const [index, text] of folded.entries()) best = Math.max(best, tokenScore(token, text) * (index === 0 ? 1 : 0.7));
    if (best === 0) return 0;
    total += best;
  }
  return total / tokens.length;
}

export function rankHits(hits: SearchHit[], options: { currentProjectId?: string | null; limit?: number; perKind?: number } = {}): SearchHit[] {
  const perKind = options.perKind ?? PER_KIND;
  const boosted = hits
    .filter((hit) => hit.score > 0)
    .map((hit) => ({ ...hit, score: hit.score + (options.currentProjectId && hit.projectId === options.currentProjectId ? 10 : 0) + (hit.severity === 'CRIT' ? 3 : hit.severity === 'WARN' ? 1 : 0) }))
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
  const counts = new Map<SearchKind, number>();
  const out: SearchHit[] = [];
  for (const hit of boosted) {
    const used = counts.get(hit.kind) ?? 0;
    if (used >= perKind) continue;
    counts.set(hit.kind, used + 1);
    out.push(hit);
    if (out.length >= (options.limit ?? SEARCH_LIMIT)) break;
  }
  return out;
}

export function incidentNumberOf(query: string): number | null {
  const match = /^#?(\d{1,7})$/.exec(query.trim());
  return match ? Number(match[1]) : null;
}
