import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dumpMajor } from '@/core/postgres/sql';
import type { PostgresConfig, PostgresSecret } from '@/core/resources/kinds';
import { isTunnelled, withForward } from '@/services/net/dial';
import { run, which } from '@/services/shell/exec';

export interface DumpTool {
  path: string | null;
  major: number | null;
}

export async function pgDumpTool(): Promise<DumpTool> {
  const path = await which('pg_dump');
  if (!path) return { path: null, major: null };
  const result = await run('pg_dump', ['--version'], { timeoutMs: 10_000 });
  return { path, major: result.code === 0 ? dumpMajor(result.stdout) : null };
}

interface Connection {
  env: Record<string, string>;
  secrets: string[];
  cleanup: () => Promise<void>;
}

async function connection(config: PostgresConfig, secret: PostgresSecret): Promise<Connection> {
  const env: Record<string, string> = {
    PGHOST: config.address,
    PGPORT: String(config.port),
    PGUSER: config.username,
    PGSSLMODE: config.sslMode === 'verify-full' && config.tls.insecure ? 'require' : config.sslMode,
    PGCONNECT_TIMEOUT: String(Math.max(2, Math.ceil(config.timeoutMs / 1000))),
    PGAPPNAME: 'wizmoni-backup',
  };
  const secrets: string[] = [];
  if (secret.password) {
    env.PGPASSWORD = secret.password;
    secrets.push(secret.password);
  }
  const needsFiles = Boolean(config.tls.ca || config.tls.cert || secret.key);
  const folder = needsFiles ? await mkdtemp(join(tmpdir(), 'wizmoni-pg-')) : null;
  if (folder) {
    if (config.tls.ca) {
      await writeFile(join(folder, 'root.crt'), config.tls.ca, { mode: 0o600 });
      env.PGSSLROOTCERT = join(folder, 'root.crt');
    }
    if (config.tls.cert) {
      await writeFile(join(folder, 'client.crt'), config.tls.cert, { mode: 0o600 });
      env.PGSSLCERT = join(folder, 'client.crt');
    }
    if (secret.key) {
      await writeFile(join(folder, 'client.key'), secret.key, { mode: 0o600 });
      env.PGSSLKEY = join(folder, 'client.key');
    }
  }
  return { env, secrets, cleanup: async () => (folder ? rm(folder, { recursive: true, force: true }) : undefined) };
}

export interface DumpResult {
  bytes: number;
  command: string;
}

function near<T>(config: PostgresConfig, work: (config: PostgresConfig) => Promise<T>): Promise<T> {
  return withForward({ host: config.address, port: config.port }, 8, (place) => work({ ...config, address: place.host, port: place.port, sslMode: 'disable' }));
}

export async function dumpDatabase(config: PostgresConfig, secret: PostgresSecret, database: string, file: string): Promise<DumpResult> {
  if (isTunnelled(config.address)) return near(config, (place) => dumpDatabase(place, secret, database, file));
  const access = await connection(config, secret);
  try {
    const result = await run('pg_dump', ['--format=custom', '--compress=6', '--no-password', '--lock-wait-timeout=60000', '--dbname', database, '--file', file], {
      env: access.env,
      secrets: access.secrets,
      timeoutMs: 6 * 60 * 60_000,
    });
    if (result.code !== 0) throw new Error(`pg_dump ${database} failed: ${result.timedOut ? 'timed out' : result.stderr.trim() || `exit ${result.code}`}`);
    return { bytes: (await stat(file)).size, command: result.command };
  } finally {
    await access.cleanup();
  }
}

export async function dumpGlobals(config: PostgresConfig, secret: PostgresSecret, file: string): Promise<DumpResult> {
  if (isTunnelled(config.address)) return near(config, (place) => dumpGlobals(place, secret, file));
  const access = await connection(config, secret);
  try {
    const result = await run('pg_dumpall', ['--globals-only', '--no-role-passwords', '--no-password', '--file', file], { env: access.env, secrets: access.secrets, timeoutMs: 10 * 60_000 });
    if (result.code !== 0) throw new Error(`pg_dumpall --globals-only failed: ${result.timedOut ? 'timed out' : result.stderr.trim() || `exit ${result.code}`}`);
    return { bytes: (await stat(file)).size, command: result.command };
  } finally {
    await access.cleanup();
  }
}
