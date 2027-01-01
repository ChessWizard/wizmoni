import type { QuerySchema, SchemaTable, SqlDialect } from '@/core/sql/complete';
import { describeError } from '@/core/format/errors';
import type { ClickHouseConfig, ClickHouseSecret, PostgresConfig, PostgresSecret } from '@/core/resources/kinds';
import { effectiveKind } from '@/core/resources/kinds';
import { chQuery, clickhouseAccess } from '@/services/clickhouse/client';
import type { Reachable } from '@/services/hosts/access';
import { reachableTargets } from '@/services/hosts/access';
import { pgQuery, postgresAccess } from '@/services/postgres/client';
import { inProject } from '@/services/remote/context';
import { getResource } from '@/services/resources/repo';

const TTL_MS = 5 * 60_000;
const MAX_ENTRIES = 50;
const MAX_COLUMNS = 12_000;
const CACHE = new Map<string, { at: number; value: QuerySchema }>();

interface ColumnRow {
  schema: string;
  table: string;
  kind: string;
  column: string;
  type: string;
  rows: number | string | null;
}

function group(rows: ColumnRow[], viewKinds: (kind: string) => boolean): SchemaTable[] {
  const tables = new Map<string, SchemaTable>();
  for (const row of rows.slice(0, MAX_COLUMNS)) {
    const key = `${row.schema}\u0000${row.table}`;
    let table = tables.get(key);
    if (!table) {
      const estimate = row.rows === null || row.rows === undefined ? null : Number(row.rows);
      table = { schema: row.schema, name: row.table, kind: viewKinds(row.kind) ? 'view' : 'table', rows: estimate !== null && Number.isFinite(estimate) && estimate >= 0 ? Math.round(estimate) : null, columns: [] };
      tables.set(key, table);
    }
    if (row.column) table.columns.push({ name: row.column, type: row.type ?? '' });
  }
  return [...tables.values()];
}

async function postgresSchema(target: Reachable, database: string | null): Promise<QuerySchema> {
  const access = postgresAccess(target.config as PostgresConfig, target.secret as PostgresSecret, database?.trim() || undefined);
  const [databases, current, columns] = await Promise.all([
    pgQuery<{ name: string }>(access, `SELECT datname AS name FROM pg_database WHERE NOT datistemplate AND datallowconn AND has_database_privilege(datname, 'CONNECT') ORDER BY datname`, [], 15_000),
    pgQuery<{ database: string; home: string | null }>(access, `SELECT current_database() AS database, current_schema() AS home`, [], 15_000),
    pgQuery<ColumnRow>(
      access,
      `SELECT n.nspname AS schema, c.relname AS table, c.relkind::text AS kind, a.attname AS column, format_type(a.atttypid, a.atttypmod) AS type,
              CASE WHEN c.reltuples >= 0 THEN c.reltuples::float8 END AS rows
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
         JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
        WHERE c.relkind IN ('r', 'v', 'm', 'p', 'f')
          AND NOT c.relispartition
          AND n.nspname NOT IN ('pg_catalog', 'information_schema')
          AND n.nspname NOT LIKE 'pg\\_toast%'
          AND n.nspname NOT LIKE 'pg\\_temp%'
          AND has_table_privilege(c.oid, 'SELECT')
        ORDER BY n.nspname, c.relname, a.attnum
        LIMIT $1`,
      [MAX_COLUMNS + 1],
      30_000,
    ),
  ]);
  return {
    dialect: 'postgres',
    databases: databases.rows.map((row) => row.name),
    database: current.rows[0]?.database ?? null,
    home: current.rows[0]?.home ?? 'public',
    tables: group(columns.rows, (kind) => kind === 'v' || kind === 'm'),
    truncated: columns.rows.length > MAX_COLUMNS,
    at: Date.now(),
  };
}

const CH_SYSTEM = `('system', 'INFORMATION_SCHEMA', 'information_schema')`;

async function clickhouseSchema(target: Reachable): Promise<QuerySchema> {
  const access = clickhouseAccess(target.config as ClickHouseConfig, target.secret as ClickHouseSecret);
  const [databases, current, columns] = await Promise.all([
    chQuery<{ name: string }>(access, `SELECT name FROM system.databases WHERE name NOT IN ${CH_SYSTEM} ORDER BY name`, { timeoutMs: 15_000 }),
    chQuery<{ home: string }>(access, `SELECT currentDatabase() AS home`, { timeoutMs: 15_000 }),
    chQuery<ColumnRow>(
      access,
      `SELECT c.database AS schema, c.table AS table, t.engine AS kind, c.name AS column, c.type AS type, t.total_rows AS rows
         FROM system.columns AS c
         LEFT JOIN system.tables AS t ON t.database = c.database AND t.name = c.table
        WHERE c.database NOT IN ${CH_SYSTEM} AND NOT startsWith(c.table, '.inner')
        ORDER BY c.database, c.table, c.position
        LIMIT {limit:UInt32}`,
      { settings: { param_limit: MAX_COLUMNS + 1 }, timeoutMs: 30_000 },
    ),
  ]);
  return {
    dialect: 'clickhouse',
    databases: databases.rows.map((row) => row.name),
    database: null,
    home: current.rows[0]?.home ?? 'default',
    tables: group(columns.rows, (kind) => kind === 'View' || kind === 'MaterializedView' || kind === 'LiveView'),
    truncated: columns.rows.length > MAX_COLUMNS,
    at: Date.now(),
  };
}

function remember(key: string, value: QuerySchema) {
  CACHE.delete(key);
  CACHE.set(key, { at: Date.now(), value });
  while (CACHE.size > MAX_ENTRIES) {
    const oldest = CACHE.keys().next().value;
    if (oldest === undefined) break;
    CACHE.delete(oldest);
  }
}

export function dialectOf(kind: string, memberKind?: string | null): SqlDialect | null {
  const effective = effectiveKind(kind as Parameters<typeof effectiveKind>[0], memberKind);
  return effective === 'postgres' ? 'postgres' : effective === 'clickhouse' ? 'clickhouse' : null;
}

export async function querySchema(resourceId: string, input: { database?: string | null; member?: string | null; fresh?: boolean } = {}): Promise<QuerySchema | { error: string }> {
  const resource = await getResource(resourceId);
  if (!resource) return { error: 'explorer.error.missing' };
  const dialect = dialectOf(resource.kind, (resource.config as { memberKind?: string }).memberKind);
  if (!dialect) return { error: 'dashboards.schema.unsupported' };
  const database = dialect === 'postgres' ? input.database?.trim() || null : null;
  const key = `${resourceId}\u0000${input.member ?? ''}\u0000${database ?? ''}`;
  const cached = CACHE.get(key);
  if (!input.fresh && cached && Date.now() - cached.at < TTL_MS) return cached.value;
  const targets = await reachableTargets(resource);
  const target = targets.find((item) => !input.member || item.id === input.member || item.name === input.member);
  if (!target) return { error: 'explorer.error.noMember' };
  try {
    const value = await inProject(resource.projectId, () => (dialect === 'postgres' ? postgresSchema(target, database) : clickhouseSchema(target)));
    remember(key, value);
    return value;
  } catch (error) {
    return { error: describeError(error) };
  }
}
