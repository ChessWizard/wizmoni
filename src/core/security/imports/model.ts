import type { Severity } from '../../rules/types';
import { htmlToDocument } from '../../knowledge/html';
import type { ImportTool, Rating } from './kinds';

export * from './kinds';

export interface ImportedFinding {
  rule: string;
  title: string;
  rating: Rating;
  packaged: boolean;
  about: string;
  fix: string;
  place: string;
  host: string;
  port: number | null;
  artifact: string;
  detail: string;
  cwe: string[];
  cve: string[];
  score: number | null;
  links: string[];
  pack: { name: string; version: string; fixed: string } | null;
}

/** Something the tool looked at, whether it found anything there or not; no ports means all of it. */
export interface ImportedPlace {
  key: string;
  also: string[];
  ports: readonly number[] | null;
}

export interface ImportedReport {
  tool: ImportTool;
  name: string;
  version: string;
  at: number | null;
  places: ImportedPlace[];
  findings: ImportedFinding[];
}

export const placeKey = (place: { host: string; artifact: string }) => (place.host ? `host:${place.host}` : place.artifact ? `artifact:${place.artifact}` : '');

export function lookedAt(report: Pick<ImportedReport, 'places'>, place: { host?: string; artifact?: string }, ports: readonly number[] | null, also: readonly string[] = []): void {
  const key = placeKey({ host: place.host ?? '', artifact: place.artifact ?? '' });
  const names = also.filter((name) => name && name !== place.host);
  const known = report.places.find((item) => item.key === key);
  if (!known) {
    report.places.push({ key, also: [...new Set(names)], ports });
    return;
  }
  known.also = [...new Set([...known.also, ...names])];
  known.ports = known.ports && ports ? [...new Set([...known.ports, ...ports])] : null;
}

export class ImportRefused extends Error {
  constructor(readonly key: 'security.import.error.unknown' | 'security.import.error.unreadable' | 'security.import.error.columns' | 'security.import.error.empty') {
    super(key);
    this.name = 'ImportRefused';
  }
}

export type Raw = Record<string, unknown>;

export const raw = (value: unknown): Raw => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Raw) : {});

export const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]);

export const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : typeof value === 'number' || typeof value === 'boolean' ? String(value) : '');

export function finding(input: Partial<ImportedFinding> & Pick<ImportedFinding, 'rule' | 'title' | 'rating'>): ImportedFinding {
  return { packaged: false, about: '', fix: '', place: '', host: '', port: null, artifact: '', detail: '', cwe: [], cve: [], score: null, links: [], pack: null, ...input };
}

const WORDS: Record<string, Rating> = {
  critical: 'critical',
  crit: 'critical',
  kritik: 'critical',
  high: 'high',
  error: 'high',
  yuksek: 'high',
  medium: 'medium',
  moderate: 'medium',
  warning: 'medium',
  warn: 'medium',
  orta: 'medium',
  low: 'low',
  note: 'low',
  minor: 'low',
  dusuk: 'low',
  info: 'info',
  information: 'info',
  informational: 'info',
  none: 'info',
  log: 'info',
  bilgi: 'info',
};

export function ratingOf(value: unknown, fallback: Rating = 'medium'): Rating {
  const word = text(value)
    .toLowerCase()
    .replaceAll('ı', 'i')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z].*$/, '');
  return WORDS[word] ?? fallback;
}

export function scoreRating(score: number): Rating {
  if (score >= 9) return 'critical';
  if (score >= 7) return 'high';
  if (score >= 4) return 'medium';
  return score > 0 ? 'low' : 'info';
}

export function scoreOf(value: unknown): number | null {
  const number = Number(text(value));
  return text(value) !== '' && Number.isFinite(number) && number >= 0 && number <= 10 ? number : null;
}

/** How soon an imported finding has to be answered; a known hole in a package counts one step lower than a proven one. */
export function importedSeverity(rating: Rating, packaged: boolean): Severity {
  if (rating === 'critical') return 'CRIT';
  if (rating === 'high') return packaged ? 'WARN' : 'CRIT';
  return rating === 'medium' && !packaged ? 'WARN' : 'INFO';
}

export function prose(html: string): string {
  if (!/<[a-z][^>]*>|&[a-z#]/i.test(html)) return html.trim();
  return htmlToDocument(`<html><body>${html}</body></html>`, 'http://localhost/').markdown.trim();
}

export const cweIn = (value: string): string[] => [...new Set([...value.matchAll(/CWE[-_ ]?(\d{1,5})/gi)].map((match) => String(Number(match[1]))))];

export const cveIn = (value: string): string[] => [...new Set([...value.matchAll(/CVE-\d{4}-\d{4,7}/gi)].map((match) => match[0].toUpperCase()))];

function linkEnd(link: string): string {
  const clean = link.replace(/[.,;]+$/, '');
  return clean.endsWith(')') && !clean.includes('(') ? clean.slice(0, -1) : clean;
}

export const linksIn = (value: string): string[] => [...new Set([...value.matchAll(/https?:\/\/[^\s<>"'\]]+/g)].map((match) => linkEnd(match[0])))].slice(0, 12);

export function placeOf(value: string): { host: string; port: number | null } {
  const clean = value.trim();
  if (!clean) return { host: '', port: null };
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(clean) ? clean : `tcp://${clean}`);
    const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    const fallback = url.protocol === 'https:' ? 443 : url.protocol === 'http:' ? 80 : null;
    return { host, port: url.port ? Number(url.port) : fallback };
  } catch {
    return { host: '', port: null };
  }
}

export function moment(value: unknown): number | null {
  const at = typeof value === 'number' ? value : Date.parse(text(value));
  return Number.isFinite(at) && at > 0 ? at : null;
}
