export type SqlDialect = 'postgres' | 'clickhouse';

export interface SchemaColumn {
  name: string;
  type: string;
}

export interface SchemaTable {
  schema: string;
  name: string;
  kind: 'table' | 'view';
  rows: number | null;
  columns: SchemaColumn[];
}

export interface QuerySchema {
  dialect: SqlDialect;
  databases: string[];
  database: string | null;
  home: string;
  tables: SchemaTable[];
  truncated: boolean;
  at: number;
}

export type CompletionKind = 'table' | 'column' | 'schema' | 'keyword' | 'function' | 'variable';

export interface Completion {
  label: string;
  insert: string;
  kind: CompletionKind;
  detail: string;
}

export interface CompletionResult {
  from: number;
  to: number;
  items: Completion[];
}

const KEYWORDS = [
  'SELECT', 'FROM', 'WHERE', 'AND', 'OR', 'NOT', 'IN', 'IS NULL', 'IS NOT NULL', 'LIKE', 'ILIKE', 'BETWEEN', 'AS', 'DISTINCT', 'GROUP BY', 'ORDER BY', 'HAVING',
  'LIMIT', 'OFFSET', 'JOIN', 'LEFT JOIN', 'INNER JOIN', 'RIGHT JOIN', 'FULL JOIN', 'CROSS JOIN', 'ON', 'USING', 'UNION ALL', 'WITH', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END',
  'ASC', 'DESC', 'NULLS LAST', 'NULLS FIRST', 'EXISTS', 'TRUE', 'FALSE', 'NULL', 'OVER', 'PARTITION BY',
];

const FUNCTIONS: Record<SqlDialect, string[]> = {
  postgres: [
    'count', 'sum', 'avg', 'min', 'max', 'coalesce', 'nullif', 'round', 'date_trunc', 'to_timestamp', 'extract', 'now', 'interval', 'lower', 'upper', 'length', 'substring',
    'string_agg', 'array_agg', 'json_agg', 'jsonb_extract_path_text', 'percentile_cont', 'generate_series', 'greatest', 'least', 'cast', 'row_number', 'lag', 'lead',
  ],
  clickhouse: [
    'count', 'sum', 'avg', 'min', 'max', 'uniq', 'uniqExact', 'countIf', 'sumIf', 'avgIf', 'quantile', 'quantiles', 'topK', 'any', 'argMax', 'argMin', 'groupArray',
    'toStartOfMinute', 'toStartOfFiveMinutes', 'toStartOfHour', 'toStartOfDay', 'toDate', 'toDateTime', 'now', 'today', 'formatReadableSize', 'round', 'if', 'multiIf',
    'coalesce', 'lower', 'upper', 'length', 'JSONExtractString', 'arrayJoin', 'dateDiff',
  ],
};

const VARIABLES: Completion[] = [
  { label: '{{from}}', insert: '{{from}}', kind: 'variable', detail: 'from' },
  { label: '{{to}}', insert: '{{to}}', kind: 'variable', detail: 'to' },
];

const TABLE_CONTEXT = new Set(['from', 'join', 'into', 'update', 'table', 'describe']);
const NOT_ALIAS = new Set([
  'where', 'join', 'left', 'right', 'inner', 'full', 'cross', 'outer', 'on', 'using', 'group', 'order', 'limit', 'offset', 'having', 'union', 'final', 'sample',
  'prewhere', 'array', 'global', 'any', 'all', 'as', 'with', 'window', 'settings', 'format', 'lateral', 'natural',
]);
const MAX_ITEMS = 60;

const PLAIN_IDENT = /^[a-z_][a-z0-9_$]*$/;
const PLAIN_CH_IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const RESERVED = new Set(['select', 'from', 'where', 'group', 'order', 'limit', 'table', 'user', 'end', 'case', 'when', 'join', 'on', 'as', 'and', 'or', 'not', 'to', 'default', 'desc', 'asc', 'offset', 'having', 'union', 'all', 'with', 'in', 'is', 'null', 'by', 'check', 'column', 'primary', 'references', 'grant', 'only', 'window', 'analyse', 'analyze', 'array', 'both', 'cast', 'collate', 'constraint', 'create', 'current_date', 'current_time', 'current_timestamp', 'current_user', 'deferrable', 'distinct', 'do', 'else', 'except', 'false', 'fetch', 'for', 'foreign', 'initially', 'intersect', 'into', 'lateral', 'leading', 'localtime', 'localtimestamp', 'placing', 'returning', 'session_user', 'some', 'symmetric', 'then', 'trailing', 'true', 'unique', 'using', 'variadic']);

export function quoteIdent(name: string, dialect: SqlDialect): string {
  if (dialect === 'clickhouse') return PLAIN_CH_IDENT.test(name) && !RESERVED.has(name.toLowerCase()) ? name : `\`${name.replace(/\\/g, '\\\\').replace(/`/g, '\\`')}\``;
  return PLAIN_IDENT.test(name) && !RESERVED.has(name) ? name : `"${name.replace(/"/g, '""')}"`;
}

function unquote(part: string): string {
  const trimmed = part.trim();
  if (trimmed.length >= 2 && ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith('`') && trimmed.endsWith('`')))) return trimmed.slice(1, -1).replace(/""/g, '"').replace(/\\`/g, '`');
  return trimmed;
}

function splitQualified(text: string): string[] {
  const parts: string[] = [];
  let current = '';
  let quote: string | null = null;
  for (const char of text) {
    if (quote) {
      current += char;
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === '`') {
      quote = char;
      current += char;
      continue;
    }
    if (char === '.') {
      parts.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  parts.push(current);
  return parts.map(unquote);
}

export function tableRef(table: Pick<SchemaTable, 'schema' | 'name'>, dialect: SqlDialect, home: string): string {
  const name = quoteIdent(table.name, dialect);
  return table.schema === home ? name : `${quoteIdent(table.schema, dialect)}.${name}`;
}

function sameName(a: string, b: string): boolean {
  return a === b || a.toLowerCase() === b.toLowerCase();
}

export function findTable(schema: QuerySchema, parts: string[]): SchemaTable | null {
  const clean = parts.filter(Boolean);
  if (!clean.length) return null;
  const name = clean[clean.length - 1];
  const owner = clean.length > 1 ? clean[clean.length - 2] : null;
  const matches = schema.tables.filter((table) => sameName(table.name, name) && (owner === null || sameName(table.schema, owner)));
  if (matches.length <= 1) return matches[0] ?? null;
  return matches.find((table) => table.schema === schema.home) ?? matches[0];
}

export interface TableUse {
  table: SchemaTable;
  alias: string | null;
}

const IDENT_PART = '(?:"(?:[^"]|"")+"|`[^`]+`|[A-Za-z_][\\w$]*)';
const TABLE_PATTERN = new RegExp(`\\b(?:from|join)\\s+(${IDENT_PART}(?:\\s*\\.\\s*${IDENT_PART})*)`, 'gi');
const ALIAS_PATTERN = new RegExp(`^\\s+(?:as\\s+)?(${IDENT_PART})`, 'i');

export function tablesInStatement(text: string, schema: QuerySchema): TableUse[] {
  const uses: TableUse[] = [];
  for (const match of text.matchAll(TABLE_PATTERN)) {
    const table = findTable(schema, splitQualified(match[1].replace(/\s+/g, '')));
    if (!table) continue;
    const following = ALIAS_PATTERN.exec(text.slice(match.index + match[0].length));
    const rawAlias = following ? unquote(following[1]) : null;
    const alias = rawAlias && !NOT_ALIAS.has(rawAlias.toLowerCase()) ? rawAlias : null;
    if (!uses.some((use) => use.table === table && use.alias === alias)) uses.push({ table, alias });
  }
  return uses;
}

function statementAround(text: string, caret: number): { text: string; offset: number } {
  let start = 0;
  let end = text.length;
  let quote: string | null = null;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quote) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') {
      quote = char;
      continue;
    }
    if (char !== ';') continue;
    if (index < caret) start = index + 1;
    else {
      end = index;
      break;
    }
  }
  return { text: text.slice(start, end), offset: start };
}

function insideString(text: string, caret: number): boolean {
  let quote: string | null = null;
  for (let index = 0; index < caret; index += 1) {
    const char = text[index];
    if (quote) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === '-' && text[index + 1] === '-') {
      const newline = text.indexOf('\n', index);
      if (newline < 0 || newline >= caret) return true;
      index = newline;
      continue;
    }
    if (char === "'") quote = char;
  }
  return quote !== null;
}

function previousWord(text: string): string | null {
  const match = /([A-Za-z_]+)\s*$/.exec(text);
  return match ? match[1].toLowerCase() : null;
}

function rank(label: string, prefix: string): number {
  if (!prefix) return 1;
  const lower = label.toLowerCase();
  const needle = prefix.toLowerCase();
  if (lower.startsWith(needle)) return lower === needle ? 0 : 1;
  const word = lower.split(/[_.\s]/).findIndex((part) => part.startsWith(needle));
  if (word > 0) return 2;
  return lower.includes(needle) ? 3 : -1;
}

function pick(items: Completion[], prefix: string): Completion[] {
  const scored: { item: Completion; score: number; index: number }[] = [];
  items.forEach((item, index) => {
    const score = rank(item.label, prefix);
    if (score >= 0) scored.push({ item, score, index });
  });
  scored.sort((a, b) => a.score - b.score || a.index - b.index);
  const seen = new Set<string>();
  const out: Completion[] = [];
  for (const { item } of scored) {
    const key = `${item.kind}:${item.insert}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length >= MAX_ITEMS) break;
  }
  return out;
}

function columnItems(table: SchemaTable, dialect: SqlDialect, owner: string | null): Completion[] {
  return table.columns.map((column) => ({ label: column.name, insert: quoteIdent(column.name, dialect), kind: 'column' as const, detail: owner ? `${owner} · ${column.type}` : column.type }));
}

function tableItems(schema: QuerySchema, only: string | null): Completion[] {
  return schema.tables
    .filter((table) => only === null || sameName(table.schema, only))
    .map((table) => ({
      label: only === null && table.schema !== schema.home ? `${table.schema}.${table.name}` : table.name,
      insert: only === null ? tableRef(table, schema.dialect, schema.home) : quoteIdent(table.name, schema.dialect),
      kind: 'table' as const,
      detail: table.kind === 'view' ? `view · ${table.schema}` : table.schema,
    }));
}

function schemaItems(schema: QuerySchema): Completion[] {
  const names = [...new Set(schema.tables.map((table) => table.schema))].sort();
  return names.map((name) => ({ label: name, insert: quoteIdent(name, schema.dialect), kind: 'schema' as const, detail: schema.dialect === 'clickhouse' ? 'database' : 'schema' }));
}

function keywordItems(dialect: SqlDialect): Completion[] {
  return [
    ...KEYWORDS.map((word) => ({ label: word, insert: word, kind: 'keyword' as const, detail: '' })),
    ...FUNCTIONS[dialect].map((name) => ({ label: name, insert: `${name}(`, kind: 'function' as const, detail: '' })),
  ];
}

export function completeSql(text: string, caret: number, schema: QuerySchema | null, dialect: SqlDialect, explicit = false): CompletionResult | null {
  const at = Math.max(0, Math.min(caret, text.length));
  if (insideString(text, at)) return null;
  const before = text.slice(0, at);
  const variable = /\{\{?\s*[a-z]*$/.exec(before);
  if (variable) return { from: at - variable[0].length, to: at, items: pick(VARIABLES, variable[0].replace(/[{\s]/g, '')) };
  const tail = /((?:(?:"(?:[^"]|"")*"|`[^`]*`|[A-Za-z_][\w$]*)\s*\.\s*)*)("(?:[^"]|"")*|`[^`]*|[A-Za-z_][\w$]*)?$/.exec(before);
  const qualifierText = tail?.[1] ?? '';
  const word = tail?.[2] ?? '';
  const from = at - word.length;
  const after = /^[\w$]*/.exec(text.slice(at))?.[0] ?? '';
  const to = at + after.length;
  const prefix = unquote(word.startsWith('"') || word.startsWith('`') ? `${word}${word[0]}` : word);
  const rest = before.slice(0, before.length - word.length - qualifierText.length);
  const statement = statementAround(`${text.slice(0, from)} ${text.slice(to)}`, from);
  if (!explicit && !word && !qualifierText) {
    const last = previousWord(rest);
    if (!last || !TABLE_CONTEXT.has(last) || !/\s$/.test(rest)) return null;
  }
  const items: Completion[] = [];
  if (qualifierText) {
    const parts = splitQualified(qualifierText.replace(/\s+/g, '').replace(/\.$/, ''));
    if (schema) {
      const uses = tablesInStatement(statement.text, schema);
      const owner = parts[parts.length - 1];
      const aliased = parts.length === 1 ? uses.find((use) => use.alias && sameName(use.alias, owner)) : undefined;
      const table = aliased?.table ?? findTable(schema, parts);
      if (table) items.push(...columnItems(table, dialect, null));
      if (parts.length === 1 && schema.tables.some((item) => sameName(item.schema, owner))) items.push(...tableItems(schema, owner));
    }
    const picked = pick(items, prefix);
    return picked.length ? { from, to, items: picked } : null;
  }
  const last = previousWord(rest);
  if (last && TABLE_CONTEXT.has(last)) {
    if (schema) items.push(...tableItems(schema, null), ...schemaItems(schema));
  } else {
    if (schema) {
      const uses = tablesInStatement(statement.text, schema);
      for (const use of uses) items.push(...columnItems(use.table, dialect, use.alias ?? use.table.name));
      for (const use of uses) if (use.alias) items.push({ label: use.alias, insert: quoteIdent(use.alias, dialect), kind: 'table', detail: use.table.name });
    }
    items.push(...keywordItems(dialect), ...VARIABLES);
    if (schema) items.push(...tableItems(schema, null));
  }
  const picked = pick(items, prefix);
  if (!picked.length) return null;
  if (!explicit && picked.length === 1 && picked[0].label.toLowerCase() === prefix.toLowerCase()) return null;
  return { from, to, items: picked };
}

const TIME_TYPE = /^(?:nullable\(|lowcardinality\()?(?:timestamp|timestamptz|date|datetime|datetime64|date32)\b/i;
const DATE_ONLY = /^(?:nullable\()?(?:date|date32)\)?$/i;

export function timeColumn(table: SchemaTable): SchemaColumn | null {
  const times = table.columns.filter((column) => TIME_TYPE.test(column.type));
  if (!times.length) return null;
  const preferred = ['created_at', 'timestamp', 'time', 'ts', 'event_time', 'occurred_at', 'at', 'date', 'inserted_at', 'updated_at'];
  for (const name of preferred) {
    const found = times.find((column) => column.name.toLowerCase() === name);
    if (found) return found;
  }
  return times[0];
}

export type TableSnippet = 'rows' | 'count' | 'series';

export function tableSnippet(table: SchemaTable, schema: Pick<QuerySchema, 'dialect' | 'home'>, kind: TableSnippet): string | null {
  const dialect = schema.dialect;
  const ref = tableRef(table, dialect, schema.home);
  if (kind === 'rows') return `SELECT *\nFROM ${ref}\nLIMIT 100`;
  if (kind === 'count') return dialect === 'clickhouse' ? `SELECT count() AS count\nFROM ${ref}` : `SELECT count(*) AS count\nFROM ${ref}`;
  const column = timeColumn(table);
  if (!column) return null;
  const name = quoteIdent(column.name, dialect);
  const dateOnly = DATE_ONLY.test(column.type.trim());
  if (dialect === 'clickhouse') {
    if (dateOnly) return `SELECT ${name} AS time, count() AS count\nFROM ${ref}\nWHERE ${name} BETWEEN toDate(toDateTime({{from}})) AND toDate(toDateTime({{to}}))\nGROUP BY time\nORDER BY time`;
    return `SELECT toStartOfHour(${name}) AS time, count() AS count\nFROM ${ref}\nWHERE ${name} BETWEEN toDateTime({{from}}) AND toDateTime({{to}})\nGROUP BY time\nORDER BY time`;
  }
  return `SELECT date_trunc('${dateOnly ? 'day' : 'hour'}', ${name}) AS time, count(*) AS count\nFROM ${ref}\nWHERE ${name} BETWEEN to_timestamp({{from}}) AND to_timestamp({{to}})\nGROUP BY 1\nORDER BY 1`;
}

export function schemaOutline(schema: QuerySchema, maxTables = 40, maxColumns = 25): string {
  const tables = [...schema.tables].sort((a, b) => (b.rows ?? -1) - (a.rows ?? -1) || a.schema.localeCompare(b.schema) || a.name.localeCompare(b.name)).slice(0, maxTables);
  const lines = tables.map((table) => {
    const columns = table.columns.slice(0, maxColumns).map((column) => `${column.name} ${column.type}`);
    const more = table.columns.length > maxColumns ? `, …+${table.columns.length - maxColumns}` : '';
    const rows = table.rows !== null && table.rows > 0 ? ` ~${table.rows} rows` : '';
    return `${tableRef(table, schema.dialect, schema.home)}${table.kind === 'view' ? ' (view)' : ''}${rows}: ${columns.join(', ')}${more}`;
  });
  if (schema.tables.length > tables.length) lines.push(`…and ${schema.tables.length - tables.length} more tables`);
  return lines.join('\n');
}
