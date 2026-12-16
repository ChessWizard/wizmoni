import { parse } from 'yaml';

export interface WorkflowJobSpec {
  key: string;
  name: string | null;
  needs: string[];
}

export function workflowJobs(text: string): WorkflowJobSpec[] | null {
  let doc: unknown;
  try {
    doc = parse(text);
  } catch {
    return null;
  }
  if (!doc || typeof doc !== 'object') return null;
  const jobs = (doc as { jobs?: unknown }).jobs;
  if (!jobs || typeof jobs !== 'object' || Array.isArray(jobs)) return null;
  const out: WorkflowJobSpec[] = [];
  for (const [key, raw] of Object.entries(jobs as Record<string, unknown>)) {
    const job = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
    const needs = typeof job.needs === 'string' ? [job.needs] : Array.isArray(job.needs) ? job.needs.filter((value): value is string => typeof value === 'string') : [];
    out.push({ key, name: typeof job.name === 'string' && job.name.trim() ? job.name.trim() : null, needs });
  }
  return out;
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function pattern(spec: WorkflowJobSpec): RegExp {
  const base = spec.name ?? spec.key;
  const body = base
    .split(/\$\{\{[\s\S]*?\}\}/)
    .map(escape)
    .join('.*');
  return new RegExp(`^${body}(?: \\(.*\\))?(?: / .*)?$`);
}

export function matchJobs(names: readonly string[], specs: readonly WorkflowJobSpec[]): Map<string, string> {
  const out = new Map<string, string>();
  const exact = new Map<string, string>();
  for (const spec of specs) {
    exact.set(spec.key, spec.key);
    if (spec.name) exact.set(spec.name, spec.key);
  }
  const patterns = specs.map((spec) => ({ key: spec.key, regex: pattern(spec), weight: (spec.name ?? spec.key).replace(/\$\{\{[\s\S]*?\}\}/g, '').length }));
  patterns.sort((a, b) => b.weight - a.weight);
  for (const name of names) {
    const direct = exact.get(name);
    if (direct) {
      out.set(name, direct);
      continue;
    }
    const found = patterns.find((entry) => entry.regex.test(name));
    if (found) out.set(name, found.key);
  }
  return out;
}

export interface GraphJob {
  id: string;
  key: string | null;
  needs: readonly string[];
  group: string | null;
  startedAt: number | null;
}

export interface GraphLayout {
  columns: { label: string | null; ids: string[] }[];
  edges: { from: string; to: string }[];
}

export function layoutJobs(jobs: readonly GraphJob[]): GraphLayout {
  if (!jobs.length) return { columns: [], edges: [] };
  const byKey = new Map<string, GraphJob[]>();
  for (const job of jobs) {
    if (!job.key) continue;
    const list = byKey.get(job.key) ?? [];
    list.push(job);
    byKey.set(job.key, list);
  }
  const groups = [...new Set(jobs.map((job) => job.group).filter((group): group is string => Boolean(group)))];
  const hasNeeds = jobs.some((job) => job.needs.some((need) => byKey.has(need)));
  if (!hasNeeds && groups.length > 0) {
    const columns: GraphLayout['columns'] = groups.map((group) => ({ label: group, ids: jobs.filter((job) => job.group === group).map((job) => job.id) }));
    const loose = jobs.filter((job) => !job.group).map((job) => job.id);
    if (loose.length) columns.push({ label: null, ids: loose });
    const edges: GraphLayout['edges'] = [];
    for (let index = 1; index < columns.length; index += 1) {
      if (columns[index].label === null) break;
      for (const to of columns[index].ids) for (const from of columns[index - 1].ids) edges.push({ from, to });
    }
    return { columns, edges: edges.length > 60 ? [] : edges };
  }
  const level = new Map<string, number>();
  const visiting = new Set<string>();
  const depth = (job: GraphJob): number => {
    const known = level.get(job.id);
    if (known !== undefined) return known;
    if (visiting.has(job.id)) return 0;
    visiting.add(job.id);
    let value = 0;
    for (const need of job.needs) for (const parent of byKey.get(need) ?? []) value = Math.max(value, depth(parent) + 1);
    visiting.delete(job.id);
    level.set(job.id, value);
    return value;
  };
  for (const job of jobs) depth(job);
  const max = Math.max(...level.values());
  const columns: GraphLayout['columns'] = Array.from({ length: max + 1 }, () => ({ label: null, ids: [] }));
  const ordered = [...jobs].sort((a, b) => (a.startedAt ?? Number.MAX_SAFE_INTEGER) - (b.startedAt ?? Number.MAX_SAFE_INTEGER));
  for (const job of ordered) columns[level.get(job.id) ?? 0].ids.push(job.id);
  const edges: GraphLayout['edges'] = [];
  for (const job of jobs) for (const need of job.needs) for (const parent of byKey.get(need) ?? []) edges.push({ from: parent.id, to: job.id });
  return { columns: columns.filter((column) => column.ids.length > 0), edges };
}
