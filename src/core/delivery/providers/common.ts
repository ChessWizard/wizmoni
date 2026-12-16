import type { LogLine, LogSection, ParsedLog } from '../logs';
import { SECTION_LINE_LIMIT, parseLine } from '../logs';
import type { CodeHost, PipelineState } from '../model';

export interface ProviderStep {
  number: number;
  name: string;
  state: PipelineState;
  startedAt: number | null;
  durationMs: number | null;
}

export interface ProviderJob {
  id: number;
  name: string;
  key: string | null;
  needs: string[];
  group: string | null;
  state: PipelineState;
  startedAt: number | null;
  finishedAt: number | null;
  durationMs: number | null;
  url: string | null;
  runner: string | null;
  steps: ProviderStep[];
}

export interface ProviderPending {
  id: number;
  name: string;
  canApprove: boolean;
  reviewers: string[];
  waitTimerMin: number | null;
}

export const REMOTE_ERRORS = ['unauthorized', 'forbidden', 'notFound', 'rateLimited', 'unreachable', 'upstream'] as const;
export type RemoteError = (typeof REMOTE_ERRORS)[number];

export function remoteErrorKey(host: Exclude<CodeHost, 'github'>, status: number | null): string {
  if (status === null) return `delivery.provider.${host}.error.unreachable`;
  if (status === 400 || status === 409 || status === 422) return 'delivery.remote.refused';
  if (status === 401) return `delivery.provider.${host}.error.unauthorized`;
  if (status === 403) return `delivery.provider.${host}.error.forbidden`;
  if (status === 404) return `delivery.provider.${host}.error.notFound`;
  if (status === 429) return `delivery.provider.${host}.error.rateLimited`;
  return `delivery.provider.${host}.error.upstream`;
}

export interface NeedsEntry {
  key: string;
  needs: readonly string[];
  implicit: boolean;
}

export function reduceNeeds(entries: readonly NeedsEntry[]): Map<string, string[]> {
  const direct = new Map(entries.map((entry) => [entry.key, [...new Set(entry.needs.filter((need) => need !== entry.key))]]));
  const ancestors = new Map<string, Set<string>>();
  const visiting = new Set<string>();
  const walk = (key: string): Set<string> => {
    const known = ancestors.get(key);
    if (known) return known;
    const found = new Set<string>();
    if (visiting.has(key)) return found;
    visiting.add(key);
    for (const need of direct.get(key) ?? []) {
      found.add(need);
      for (const above of walk(need)) found.add(above);
    }
    visiting.delete(key);
    ancestors.set(key, found);
    return found;
  };
  const out = new Map<string, string[]>();
  for (const entry of entries) {
    const needs = direct.get(entry.key) ?? [];
    if (!entry.implicit) {
      out.set(entry.key, needs);
      continue;
    }
    out.set(
      entry.key,
      needs.filter((need) => !needs.some((other) => other !== need && walk(other).has(need))),
    );
  }
  return out;
}

export function spanMs(from: Date | null, to: Date | null): number | null {
  return from && to ? Math.max(0, to.getTime() - from.getTime()) : null;
}

export function clip(text: string | null | undefined, limit: number): string | null {
  if (!text) return null;
  const trimmed = text.trim();
  return trimmed ? trimmed.slice(0, limit) : null;
}

export interface TextSection {
  name: string;
  state: PipelineState | null;
  lines: { text: string; at: number | null; kind?: LogLine['kind'] }[];
}

export function sectionedLog(sections: readonly TextSection[], limit = SECTION_LINE_LIMIT): ParsedLog {
  let count = 0;
  let errors = 0;
  let warnings = 0;
  const out: LogSection[] = sections.map((section, index) => {
    const lines: LogLine[] = [];
    let sectionErrors = 0;
    let sectionWarnings = 0;
    let previous: number | null = null;
    for (const entry of section.lines) {
      const parsed = parseLine(entry.text, count + 1, entry.at ?? previous);
      if (!parsed) continue;
      count += 1;
      const line: LogLine = { ...parsed, at: entry.at ?? parsed.at, kind: entry.kind ?? parsed.kind };
      previous = line.at;
      if (line.kind === 'error') sectionErrors += 1;
      if (line.kind === 'warning') sectionWarnings += 1;
      lines.push(line);
    }
    errors += sectionErrors;
    warnings += sectionWarnings;
    const trimmed = lines.length > limit ? [...lines.slice(0, Math.floor(limit / 4)), ...lines.slice(lines.length - (limit - Math.floor(limit / 4)))] : lines;
    return { step: index + 1, name: section.name, state: section.state, lines: trimmed, hidden: lines.length - trimmed.length, errors: sectionErrors, warnings: sectionWarnings };
  });
  return { sections: out, lines: count, errors, warnings };
}

export function providerCommitUrl(provider: CodeHost, repositoryUrl: string | null, sha: string | null): string | null {
  if (!repositoryUrl || !sha || !/^[0-9a-f]{7,64}$/i.test(sha)) return null;
  if (provider === 'github') return `${repositoryUrl}/commit/${sha}`;
  if (provider === 'gitlab') return `${repositoryUrl}/-/commit/${sha}`;
  return null;
}
