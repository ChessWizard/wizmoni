import type { Severity } from '../rules/types';
import type { CheckOutcome } from './checks';
import { failed, passed, skipped, unreadable, worstOf } from './checks';
import { listed } from './stores';

export type RepositoryAlertKind = 'dependency' | 'code' | 'secret';
export type AlertRating = 'critical' | 'high' | 'medium' | 'low';

export interface RepositoryAlert {
  kind: RepositoryAlertKind;
  name: string;
  title: string;
  rating: AlertRating;
  place: string;
  fixed: string | null;
  url: string;
}

export interface RepositoryFacts {
  repository: string;
  branch: string;
  guarded: boolean | null;
  alerts: RepositoryAlert[] | null;
  error: string | null;
}

type Raw = Record<string, unknown>;
const raw = (value: unknown): Raw => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Raw) : {});
const text = (value: unknown): string => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '');

function ratingOf(value: unknown): AlertRating {
  const word = text(value).toLowerCase();
  if (word === 'critical') return 'critical';
  if (word === 'high' || word === 'error') return 'high';
  return word === 'low' || word === 'note' || word === 'none' ? 'low' : 'medium';
}

export function dependencyAlert(value: unknown): RepositoryAlert {
  const item = raw(value);
  const dependency = raw(item.dependency);
  const advisory = raw(item.security_advisory);
  const vulnerability = raw(item.security_vulnerability);
  return {
    kind: 'dependency',
    name: text(raw(dependency.package).name),
    title: `${text(advisory.cve_id) || text(advisory.ghsa_id)} ${text(advisory.summary)}`.trim().slice(0, 200),
    rating: ratingOf(vulnerability.severity ?? advisory.severity),
    place: text(dependency.manifest_path),
    fixed: text(raw(vulnerability.first_patched_version).identifier) || null,
    url: text(item.html_url),
  };
}

export function codeAlert(value: unknown): RepositoryAlert {
  const item = raw(value);
  const rule = raw(item.rule);
  const location = raw(raw(item.most_recent_instance).location);
  const line = text(location.start_line);
  return { kind: 'code', name: text(rule.id) || text(rule.name), title: text(rule.description).slice(0, 200), rating: ratingOf(rule.security_severity_level ?? rule.severity), place: `${text(location.path)}${line ? `:${line}` : ''}`, fixed: null, url: text(item.html_url) };
}

export function secretAlert(value: unknown): RepositoryAlert {
  const item = raw(value);
  const name = text(item.secret_type_display_name) || text(item.secret_type);
  return { kind: 'secret', name, title: name, rating: 'critical', place: '', fixed: null, url: text(item.html_url) };
}

const SEVERITY: Record<AlertRating, Severity> = { critical: 'CRIT', high: 'WARN', medium: 'INFO', low: 'INFO' };
const ORDER: readonly AlertRating[] = ['critical', 'high', 'medium', 'low'];

export function repositoryAlertsOutcome(facts: readonly RepositoryFacts[]): CheckOutcome {
  const key = 'security.repository.alerts';
  if (!facts.length) return skipped(key, 'noRepository');
  const read = facts.filter((item) => item.alerts !== null);
  if (!read.length) {
    const error = facts.find((item) => item.error)?.error;
    return error ? unreadable(key, error) : skipped(key, 'noAlerts');
  }
  const found = read.flatMap((item) => (item.alerts ?? []).map((alert) => ({ repository: item.repository, ...alert }))).sort((a, b) => ORDER.indexOf(a.rating) - ORDER.indexOf(b.rating));
  if (!found.length) return passed(key, { repositories: read.map((item) => item.repository) });
  const count = (kind: RepositoryAlertKind) => found.filter((item) => item.kind === kind).length;
  return failed(
    key,
    worstOf(found.map((item) => SEVERITY[item.rating])) ?? 'WARN',
    { count: found.length, dependencies: count('dependency'), code: count('code'), secrets: count('secret'), places: listed([...new Set(found.map((item) => item.repository))], 3), items: listed(found.map((item) => item.name), 4), name: found[0].name },
    { alerts: found.slice(0, 40).map((item) => ({ repository: item.repository, kind: item.kind, name: item.name, rating: item.rating, place: item.place, fixed: item.fixed, title: item.title, url: item.url })) },
  );
}

export function branchOutcome(facts: readonly RepositoryFacts[]): CheckOutcome {
  const key = 'security.repository.branch';
  if (!facts.length) return skipped(key, 'noRepository');
  const read = facts.filter((item) => item.guarded !== null);
  if (!read.length) return unreadable(key, facts.find((item) => item.error)?.error ?? '');
  const open = read.filter((item) => item.guarded === false);
  if (!open.length) return passed(key, { repositories: read.map((item) => `${item.repository}#${item.branch}`) });
  return failed(key, 'WARN', { count: open.length, items: listed(open.map((item) => `${item.repository} (${item.branch})`), 3), branch: open[0].branch }, { repositories: open.map((item) => ({ repository: item.repository, branch: item.branch })) });
}
