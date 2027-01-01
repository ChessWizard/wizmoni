import { groupMetrics, metricPattern, metricStem } from '@/core/metrics/catalog';
import type { QuerySchema, SqlDialect } from '@/core/sql/complete';
import { schemaOutline } from '@/core/sql/complete';

export interface PlanResource {
  id: string;
  name: string;
  kind: string;
  keys: readonly string[];
}

export interface PlanTarget {
  id: string;
  name: string;
}

export interface PlanSources {
  resources: readonly PlanResource[];
  relations: ReadonlyMap<string, string>;
  slos: readonly PlanTarget[];
  checks: readonly PlanTarget[];
  budgets: readonly PlanTarget[];
  schedules: readonly PlanTarget[];
}

export interface PlanQuerySource {
  id: string;
  name: string;
  dialect: SqlDialect;
  schema: QuerySchema | null;
  error: string | null;
}

const MAX_GROUPS = 120;

function groupNote(family: string, name: string | null, sources: PlanSources, names: ReadonlyMap<string, string>): string {
  if (!name) return '';
  if (family === 'relIn' || family === 'relOut') return ` (relation ${sources.relations.get(name) ?? name})`;
  if (family === 'member') return ` (member ${names.get(name) ?? name})`;
  return '';
}

export function planSourcesBlock(sources: PlanSources, explain: (id: string) => string): string {
  const names = new Map(sources.resources.map((resource) => [resource.id, resource.name]));
  const lines: string[] = ['<dashboard_sources>', 'Resources, with the metric keys each one records now:'];
  const dictionary = new Map<string, string>();
  for (const resource of sources.resources) {
    lines.push(`- ${resource.name} (id: ${resource.id}, kind: ${resource.kind})`);
    if (!resource.keys.length) {
      lines.push('  no metrics recorded yet');
      continue;
    }
    const stems = new Map<string, { leaves: string[]; note: string }>();
    const other: string[] = [];
    for (const group of groupMetrics(resource.keys.map((key) => ({ key })))) {
      for (const item of group.items) {
        const stem = metricStem(item.doc);
        if (!stem || !item.doc.id) {
          other.push(item.key);
          continue;
        }
        const entry = stems.get(stem.stem) ?? { leaves: [], note: groupNote(group.family, group.name, sources, names) };
        entry.leaves.push(stem.leaf);
        stems.set(stem.stem, entry);
        if (!dictionary.has(metricPattern(item.doc))) dictionary.set(metricPattern(item.doc), item.doc.id);
      }
    }
    for (const [stem, entry] of [...stems].slice(0, MAX_GROUPS)) lines.push(`  ${stem}.{${entry.leaves.join(', ')}}${entry.note}`);
    if (stems.size > MAX_GROUPS) lines.push(`  … ${stems.size - MAX_GROUPS} more groups not listed`);
    if (other.length) lines.push(`  other keys: ${other.join(', ')}`);
  }
  if (dictionary.size) {
    lines.push('', 'What each measure means:');
    for (const [pattern, id] of dictionary) lines.push(`- ${pattern}: ${explain(id)}`);
  }
  const targets = (title: string, items: readonly PlanTarget[]) => {
    lines.push('', items.length ? `${title}:` : `${title}: none`);
    for (const item of items) lines.push(`- ${item.name} (id: ${item.id})`);
  };
  targets('SLOs', sources.slos);
  targets('Synthetic checks', sources.checks);
  targets('Cost budgets', sources.budgets);
  targets('On-call schedules', sources.schedules);
  lines.push('</dashboard_sources>');
  return lines.join('\n');
}

export function planQueryBlock(sources: readonly PlanQuerySource[], maxTables = 40): string {
  if (!sources.length) return '';
  const lines = ['<query_sources>', 'Databases a query widget can read with SQL, with the tables each one holds (largest first) and their columns:'];
  for (const source of sources) {
    lines.push('', `- ${source.name} (id: ${source.id}, ${source.dialect === 'postgres' ? 'PostgreSQL' : 'ClickHouse'})`);
    if (!source.schema) {
      lines.push(`  its tables could not be read (${source.error ?? 'unknown error'}); plan no query widget on it`);
      continue;
    }
    const schema = source.schema;
    if (schema.dialect === 'postgres') {
      const others = schema.databases.filter((name) => name !== schema.database);
      lines.push(`  database: ${schema.database ?? 'default'}; other databases: ${others.length ? others.join(', ') : 'none'}; names without a schema resolve in ${schema.home}`);
    } else {
      lines.push(`  default database: ${schema.home}; write other tables as database.table`);
    }
    if (!schema.tables.length) lines.push('  no readable tables');
    else for (const line of schemaOutline(schema, maxTables).split('\n')) lines.push(`  ${line}`);
  }
  lines.push('</query_sources>');
  return lines.join('\n');
}

export interface PlanCatalog {
  resources: ReadonlyMap<string, ReadonlySet<string>>;
  kinds: ReadonlyMap<string, string>;
  names: ReadonlyMap<string, readonly string[]>;
  sql: ReadonlyMap<string, SqlDialect>;
  slos: ReadonlySet<string>;
  checks: ReadonlySet<string>;
  budgets: ReadonlySet<string>;
  schedules: ReadonlySet<string>;
}

function nameIndex(items: readonly { id: string; name: string }[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const item of items) {
    const name = item.name.trim().toLowerCase();
    if (name) out.set(name, [...(out.get(name) ?? []), item.id]);
  }
  return out;
}

export function planCatalog(sources: PlanSources, queries: readonly PlanQuerySource[] = []): PlanCatalog {
  const ids = (items: readonly PlanTarget[]) => new Set(items.map((item) => item.id));
  return {
    resources: new Map(sources.resources.map((resource) => [resource.id, new Set(resource.keys)])),
    kinds: new Map(sources.resources.map((resource) => [resource.id, resource.kind])),
    names: nameIndex([...sources.resources, ...queries, ...sources.slos, ...sources.checks, ...sources.budgets, ...sources.schedules]),
    sql: new Map(queries.filter((source) => source.schema).map((source) => [source.id, source.dialect])),
    slos: ids(sources.slos),
    checks: ids(sources.checks),
    budgets: ids(sources.budgets),
    schedules: ids(sources.schedules),
  };
}

/** The metrics any resource of a kind records. */
export function kindKeys(catalog: PlanCatalog, kind: string): Set<string> {
  const keys = new Set<string>();
  for (const [id, own] of catalog.resources) if (catalog.kinds.get(id) === kind) for (const key of own) keys.add(key);
  return keys;
}

function bare(value: string): string {
  return value.trim().replace(/^[`'"]+|[`'"]+$/g, '').trim();
}

export function expandKey(raw: string): string[] {
  const key = bare(raw);
  const match = /^(.*?)\{([^{}]*)\}(.*)$/.exec(key);
  if (!match) return key ? [key] : [];
  const [, head, body, tail] = match;
  return body
    .split(',')
    .map((leaf) => leaf.trim())
    .filter(Boolean)
    .flatMap((leaf) => expandKey(`${head}${leaf}${tail}`));
}

export function matchKeys(raw: readonly string[], known: ReadonlySet<string>): { found: string[]; missing: string[] } {
  const lower = new Map<string, string>();
  for (const key of known) if (!lower.has(key.toLowerCase())) lower.set(key.toLowerCase(), key);
  const found: string[] = [];
  const missing: string[] = [];
  for (const key of raw.flatMap(expandKey)) {
    const hit = known.has(key) ? key : lower.get(key.toLowerCase());
    if (hit) {
      if (!found.includes(hit)) found.push(hit);
    } else if (!missing.includes(key)) missing.push(key);
  }
  return { found, missing };
}

export function resolveId(raw: string | null, ids: { has(id: string): boolean }, names: ReadonlyMap<string, readonly string[]>): string | null {
  const value = raw ? bare(raw) : '';
  if (!value) return null;
  if (ids.has(value)) return value;
  return names.get(value.toLowerCase())?.find((id) => ids.has(id)) ?? null;
}
