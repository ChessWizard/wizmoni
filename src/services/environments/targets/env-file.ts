import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { SftpTarget } from '@/core/backups/types';
import { canWrite, mergeEnvFile, readEnvFile } from '@/core/environments/dotenv';
import { envFileTargetSchema } from '@/core/environments/model';
import { decryptSecret } from '@/services/auth/crypto';
import { sftpBatch } from '@/services/backups/sftp';
import { underHome } from '@/services/paths';
import { EnvError } from '../errors';
import { printOf } from '../prints';
import type { TargetAdapter, TargetRow } from './types';

const TIMEOUT_MS = 60_000;

function placeOf(row: TargetRow) {
  const config = envFileTargetSchema.parse(row.config);
  const privateKey = decryptSecret(row.secret);
  if (!privateKey) throw new EnvError('env.error.sshKey');
  const target = { host: config.host, port: config.port, username: config.username, hostKeys: config.hostKeys, path: '/' } as SftpTarget;
  return { config, run: (lines: string[]) => sftpBatch(target, { privateKey }, lines, TIMEOUT_MS) };
}

export interface FileFacts {
  mode: string;
  uid: string;
  gid: string;
}

export function fileFacts(listing: string, path: string): FileFacts | null {
  const name = path.split('/').pop() ?? '';
  for (const line of listing.split('\n')) {
    const match = /^-([rwxsStT-]{9})\S*\s+\S+\s+(\S+)\s+(\S+)\s+\d+\s+\w{3}\s+\d+\s+[\d:]+\s+(.+)$/.exec(line.trim());
    if (match && match[4].split('/').pop() === name) return { mode: octal(match[1]), uid: match[2], gid: match[3] };
  }
  return null;
}

function octal(text: string): string {
  return [0, 3, 6].map((at) => (text[at] === 'r' ? 4 : 0) + (text[at + 1] === 'w' ? 2 : 0) + (/[xst]/.test(text[at + 2]) ? 1 : 0)).join('');
}

function quote(path: string): string {
  return `"${path}"`;
}

async function withFolder<T>(work: (folder: string) => Promise<T>): Promise<T> {
  const folder = underHome('tmp', `env-${randomUUID()}`);
  await mkdir(folder, { recursive: true, mode: 0o700 });
  try {
    return await work(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

async function fetchFile(run: (lines: string[]) => Promise<string>, path: string, folder: string): Promise<{ text: string; facts: FileFacts | null }> {
  const facts = fileFacts(await run([`-ls -ln ${quote(path)}`]), path);
  if (!facts) return { text: '', facts: null };
  const local = join(folder, 'current');
  await run([`get ${quote(path)} ${quote(local)}`]);
  return { text: await readFile(local, 'utf8'), facts };
}

export const envFileTarget: TargetAdapter = {
  async read(row) {
    const { config, run } = placeOf(row);
    return withFolder(async (folder) => {
      const { text, facts } = await fetchFile(run, config.path, folder);
      const parsed = readEnvFile(text, config.format);
      return {
        exists: facts !== null,
        warnings: [...(parsed.invalid.length ? ['env.warning.fileLines'] : []), ...(facts && facts.mode.slice(2) !== '0' ? ['env.warning.fileMode'] : [])],
        values: parsed.pairs.map((pair) => ({ name: pair.key, kind: null, value: pair.value, print: printOf(pair.value), updatedAt: null })),
      };
    });
  },

  async apply(row, input) {
    const { config, run } = placeOf(row);
    const broken = input.set.filter((item) => !canWrite(item.value, config.format));
    if (broken.length) throw new EnvError('env.error.fileMultiline', broken.map((item) => item.name).join(', '));
    if (input.dryRun) return { detail: { path: config.path }, warnings: [] };
    return withFolder(async (folder) => {
      const { text, facts } = await fetchFile(run, config.path, folder);
      const next = mergeEnvFile(text, input.set.map((item) => ({ key: item.name, value: item.value })), input.remove.map((item) => item.name), config.format);
      const local = join(folder, 'next');
      await writeFile(local, next, { mode: 0o600 });
      const incoming = `${config.path}.wizmoni-${randomUUID().slice(0, 8)}`;
      await run([`put ${quote(local)} ${quote(incoming)}`, `chmod ${facts?.mode ?? '600'} ${quote(incoming)}`]);
      const mine = facts ? fileFacts(await run([`ls -ln ${quote(incoming)}`]), incoming) : null;
      const sameOwner = !facts || (mine?.uid === facts.uid && mine.gid === facts.gid);
      try {
        if (sameOwner) await run([`rename ${quote(incoming)} ${quote(config.path)}`]);
        else await run([`put ${quote(local)} ${quote(config.path)}`, `rm ${quote(incoming)}`]);
      } catch (error) {
        await run([`-rm ${quote(incoming)}`]).catch(() => undefined);
        throw error;
      }
      return { detail: { path: config.path, replaced: sameOwner }, warnings: [] };
    });
  },
};
