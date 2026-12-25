import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { NatsConfig, NatsSecret } from '@/core/resources/kinds';
import type { Binary } from '@/services/shell/exec';
import { isTunnelledUrl } from '@/services/net/dial';
import { withNatsForward } from '@/services/nats/client';
import { run } from '@/services/shell/exec';
import { withSecretFiles } from '@/services/shell/secret-files';

/**
 * Stream backups are the `nats` CLI's own: `nats stream backup` writes a directory that
 * `nats stream restore` reads back. wizmoni runs it and records the command, so a backup
 * can always be restored without wizmoni.
 */
/** The `nats` CLI's own environment for a resource, with key material written to private files for the length of the command. */
export async function withNatsCli<T>(config: NatsConfig, secret: NatsSecret, work: (env: Record<string, string>) => Promise<T>): Promise<T> {
  if (isTunnelledUrl(config.serverUrl)) return withNatsForward(config, 4, (near) => withNatsCli(near, {}, work));
  const files = {
    creds: config.authMode === 'creds' ? secret.creds : undefined,
    'user.nk': config.authMode === 'nkey' ? secret.nkeySeed : undefined,
    'ca.pem': config.clientTls.ca || undefined,
    'cert.pem': config.clientTls.cert || undefined,
    'key.pem': secret.clientKey,
  };
  return withSecretFiles(files, (paths) => {
    const env: Record<string, string> = { NATS_URL: config.serverUrl };
    if (config.authMode === 'token' && secret.token) env.NATS_TOKEN = secret.token;
    if (config.authMode === 'userpass') {
      env.NATS_USER = config.username;
      if (secret.password) env.NATS_PASSWORD = secret.password;
    }
    if (paths.creds) env.NATS_CREDS = paths.creds;
    if (paths['user.nk']) env.NATS_NKEY = paths['user.nk'];
    if (paths['ca.pem']) env.NATS_CA = paths['ca.pem'];
    if (paths['cert.pem']) env.NATS_CERT = paths['cert.pem'];
    if (paths['key.pem']) env.NATS_KEY = paths['key.pem'];
    return work(env);
  });
}

async function directorySize(path: string): Promise<number> {
  let total = 0;
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const full = join(path, entry.name);
    total += entry.isDirectory() ? await directorySize(full) : (await stat(full)).size;
  }
  return total;
}

export interface StreamBackupResult {
  stream: string;
  dir: string;
  bytes: number;
  command: string;
  restoreCommand: string;
}

export async function backupStream(
  config: NatsConfig,
  secret: NatsSecret,
  stream: string,
  dir: string,
  withConsumers: boolean,
): Promise<StreamBackupResult> {
  if (!config.serverUrl) throw new Error('Stream backups need the client address (nats://…) of the server.');
  const binary: Binary = 'nats';
  const args = ['stream', 'backup', stream, dir, '--no-progress', withConsumers ? '--consumers' : '--no-consumers'];
  const result = await withNatsCli(config, secret, (env) => run(binary, args, { env, timeoutMs: 60 * 60_000 }));
  if (result.code !== 0) {
    throw new Error(result.stderr.trim() || result.stdout.trim() || `nats stream backup exited with ${result.code}`);
  }
  return {
    stream,
    dir,
    bytes: await directorySize(dir),
    command: `NATS_URL=${config.serverUrl} ${result.command}`,
    restoreCommand: `NATS_URL=${config.serverUrl} nats stream restore ${dir}`,
  };
}
