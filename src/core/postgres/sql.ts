const READ_STARTS = new Set(['select', 'with', 'values', 'table', 'show', 'explain']);

const BLOCKED_FUNCTIONS = [
  'pg_terminate_backend',
  'pg_cancel_backend',
  'pg_reload_conf',
  'pg_rotate_logfile',
  'pg_switch_wal',
  'pg_create_restore_point',
  'pg_promote',
  'pg_wal_replay_pause',
  'pg_wal_replay_resume',
  'pg_create_physical_replication_slot',
  'pg_create_logical_replication_slot',
  'pg_drop_replication_slot',
  'pg_copy_physical_replication_slot',
  'pg_copy_logical_replication_slot',
  'pg_replication_slot_advance',
  'pg_logical_emit_message',
  'pg_replication_origin_create',
  'pg_replication_origin_drop',
  'pg_replication_origin_advance',
  'pg_advisory_lock',
  'pg_advisory_xact_lock',
  'pg_try_advisory_lock',
  'pg_try_advisory_xact_lock',
  'pg_read_file',
  'pg_read_binary_file',
  'pg_ls_dir',
  'pg_stat_file',
  'pg_file_write',
  'lo_import',
  'lo_export',
  'lo_unlink',
  'dblink',
  'dblink_exec',
  'set_config',
  'pg_stat_reset',
  'pg_stat_statements_reset',
  'pg_stat_reset_shared',
  'pg_stat_reset_single_table_counters',
  'pg_stat_reset_slru',
  'pg_stat_reset_replication_slot',
  'pg_sleep',
  'pg_sleep_for',
  'pg_sleep_until',
];

function stripped(sql: string): string {
  let out = '';
  let index = 0;
  while (index < sql.length) {
    const char = sql[index];
    const next = sql[index + 1];
    if (char === '-' && next === '-') {
      const end = sql.indexOf('\n', index);
      index = end === -1 ? sql.length : end;
      out += ' ';
      continue;
    }
    if (char === '/' && next === '*') {
      let depth = 1;
      index += 2;
      while (index < sql.length && depth > 0) {
        if (sql[index] === '/' && sql[index + 1] === '*') {
          depth += 1;
          index += 2;
        } else if (sql[index] === '*' && sql[index + 1] === '/') {
          depth -= 1;
          index += 2;
        } else index += 1;
      }
      out += ' ';
      continue;
    }
    if (char === "'" || char === '"') {
      const quote = char;
      index += 1;
      while (index < sql.length) {
        if (sql[index] === quote && sql[index + 1] === quote) index += 2;
        else if (sql[index] === quote) break;
        else index += 1;
      }
      index += 1;
      out += quote === '"' ? ' "x" ' : " '' ";
      continue;
    }
    if (char === '$') {
      const tag = /^\$[A-Za-z_]?[A-Za-z0-9_]*\$/.exec(sql.slice(index));
      if (tag) {
        const end = sql.indexOf(tag[0], index + tag[0].length);
        index = end === -1 ? sql.length : end + tag[0].length;
        out += " '' ";
        continue;
      }
    }
    out += char;
    index += 1;
  }
  return out;
}

export type ReadCheck = { ok: true; statement: string; cursor: boolean } | { ok: false; reason: string };

export function postgresReadOnlyStatement(sql: string): ReadCheck {
  const statement = sql.trim().replace(/;\s*$/, '').trim();
  if (!statement) return { ok: false, reason: 'Write a statement to run.' };
  const bare = stripped(statement);
  if (bare.includes(';')) return { ok: false, reason: 'Run one statement at a time.' };
  const first = /^\s*\(*\s*([A-Za-z]+)/.exec(bare)?.[1]?.toLowerCase() ?? '';
  if (!READ_STARTS.has(first)) return { ok: false, reason: 'Only statements that read run here: SELECT, WITH, VALUES, TABLE, SHOW or EXPLAIN.' };
  const lower = bare.toLowerCase();
  if (first === 'explain' && /\banalyze\b/.test(lower) && /\b(insert|update|delete|merge|create|drop|alter|truncate)\b/.test(lower)) {
    return { ok: false, reason: 'EXPLAIN ANALYZE runs the statement; only reading statements can be analysed here.' };
  }
  if (/\b(into)\b/.test(lower) && first === 'select') return { ok: false, reason: 'SELECT … INTO creates a table; it does not run here.' };
  if (/\bfor\s+(update|no\s+key\s+update|share|key\s+share)\b/.test(lower)) return { ok: false, reason: 'Row locks (FOR UPDATE, FOR SHARE) are not taken from here.' };
  const blocked = BLOCKED_FUNCTIONS.find((name) => new RegExp(`\\b${name}\\s*\\(`).test(lower));
  if (blocked) return { ok: false, reason: `${blocked}() acts on the server; it does not run from the explorer.` };
  return { ok: true, statement, cursor: first === 'select' || first === 'with' || first === 'values' || first === 'table' };
}

export function pgIdentifier(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

export function pgLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

export type PostgresLogLevel = 'debug' | 'info' | 'warn' | 'error';

const SEVERITY: Record<string, PostgresLogLevel> = {
  DEBUG: 'debug',
  DEBUG1: 'debug',
  DEBUG2: 'debug',
  DEBUG3: 'debug',
  DEBUG4: 'debug',
  DEBUG5: 'debug',
  LOG: 'info',
  INFO: 'info',
  NOTICE: 'info',
  STATEMENT: 'info',
  DETAIL: 'info',
  HINT: 'info',
  CONTEXT: 'info',
  WARNING: 'warn',
  ERROR: 'error',
  FATAL: 'error',
  PANIC: 'error',
};

export function levelOfPostgres(severity: string): PostgresLogLevel {
  return SEVERITY[severity.toUpperCase()] ?? 'info';
}

export interface PostgresLogLine {
  at: number;
  level: PostgresLogLevel;
  severity: string;
  text: string;
  pid: string | null;
}

const STDERR_LINE = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?)(?: ([A-Z]{2,5}|[+-]\d{2}(?::?\d{2})?))?\s.*?\b(DEBUG[1-5]?|LOG|INFO|NOTICE|WARNING|ERROR|FATAL|PANIC|STATEMENT|DETAIL|HINT|CONTEXT):\s+(.*)$/;

function parseTime(stamp: string, zone: string | undefined): number {
  const iso = stamp.replace(' ', 'T');
  if (!zone || zone === 'UTC' || zone === 'GMT') return Date.parse(`${iso}Z`) || 0;
  if (/^[+-]\d{2}/.test(zone)) return Date.parse(`${iso}${zone.length === 3 ? `${zone}:00` : zone}`) || 0;
  return Date.parse(iso) || 0;
}

export function parsePostgresLog(text: string): PostgresLogLine[] {
  const lines: PostgresLogLine[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '');
    if (!line.trim()) continue;
    if (line.startsWith('{')) {
      try {
        const json = JSON.parse(line) as { timestamp?: string; error_severity?: string; message?: string; pid?: number; statement?: string; detail?: string };
        const severity = json.error_severity ?? 'LOG';
        lines.push({
          at: Date.parse((json.timestamp ?? '').replace(' ', 'T').replace(/ ([A-Z]{3})$/, 'Z')) || 0,
          level: levelOfPostgres(severity),
          severity,
          text: [json.message, json.detail ? `DETAIL: ${json.detail}` : '', json.statement ? `STATEMENT: ${json.statement}` : ''].filter(Boolean).join('\n'),
          pid: json.pid === undefined ? null : String(json.pid),
        });
        continue;
      } catch {
      }
    }
    const match = STDERR_LINE.exec(line);
    if (match) {
      const pid = /\[(\d+)\]/.exec(line)?.[1] ?? null;
      const severity = match[3];
      const continuation = severity === 'STATEMENT' || severity === 'DETAIL' || severity === 'HINT' || severity === 'CONTEXT';
      const previous = lines[lines.length - 1];
      if (continuation && previous && previous.pid === pid) {
        previous.text += `\n${severity}: ${match[4]}`;
        continue;
      }
      lines.push({ at: parseTime(match[1], match[2]), level: levelOfPostgres(severity), severity, text: match[4], pid });
      continue;
    }
    const previous = lines[lines.length - 1];
    if (previous && /^\s/.test(line)) previous.text += `\n${line.trim()}`;
    else lines.push({ at: 0, level: 'info', severity: 'LOG', text: line, pid: null });
  }
  return lines;
}

export function restoreCommand(database: string, file: string, address: string, port: number, username: string): string {
  const quote = (value: string) => (/^[A-Za-z0-9_.\-/:@]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`);
  return `pg_restore --clean --if-exists --no-owner -h ${quote(address)} -p ${port} -U ${quote(username)} -d ${quote(database)} ${quote(file)}`;
}

export function dumpMajor(versionOutput: string): number | null {
  const match = /(\d+)(?:\.(\d+))?/.exec(versionOutput.replace(/^[^\d]*/, ''));
  return match ? Number(match[1]) : null;
}
