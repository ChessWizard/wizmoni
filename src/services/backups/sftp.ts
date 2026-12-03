import { createHash } from 'node:crypto';
import type { SftpTarget, TargetSecret } from '@/core/backups/types';
import { run } from '@/services/shell/exec';
import { withSecretFiles } from '@/services/shell/secret-files';

/**
 * SFTP through OpenSSH's own `sftp` in batch mode: key authentication only, the server's host
 * key pinned in a private known_hosts file, never a password and never trust on first use.
 */
function quote(path: string): string {
  return `"${path.replace(/(["\\])/g, '\\$1')}"`;
}

export function sftpCommandsFor(lines: string[]): string {
  return `${lines.join('\n')}\n`;
}

export async function sftpBatch(target: SftpTarget, secret: TargetSecret, lines: string[], timeoutMs = 30 * 60_000) {
  if (!secret.privateKey) throw new Error('The SFTP target has no private key stored.');
  return withSecretFiles({ id_key: secret.privateKey, known_hosts: target.hostKeys }, async (paths) => {
    const result = await run(
      'sftp',
      [
        '-b',
        '-',
        '-P',
        String(target.port),
        '-i',
        paths.id_key,
        '-o',
        'BatchMode=yes',
        '-o',
        'IdentitiesOnly=yes',
        '-o',
        'StrictHostKeyChecking=yes',
        '-o',
        `UserKnownHostsFile=${paths.known_hosts}`,
        '-o',
        'ConnectTimeout=15',
        `${target.username}@${target.host}`,
      ],
      { input: sftpCommandsFor(lines), timeoutMs },
    );
    if (result.code !== 0) {
      const detail = (result.stderr || result.stdout).split('\n').filter((line) => line.trim() && !line.startsWith('sftp>')).slice(-3).join(' ');
      throw new Error(`sftp: ${detail || `exited with ${result.code}`}`);
    }
    return result.stdout;
  });
}

/** Directories from the root down, each made if missing; `-` lets mkdir fail when it already exists. */
export function mkdirAll(path: string): string[] {
  const parts = path.split('/').filter(Boolean);
  const absolute = path.startsWith('/');
  return parts.map((_, index) => `-mkdir ${quote(`${absolute ? '/' : ''}${parts.slice(0, index + 1).join('/')}`)}`);
}

export function putTree(local: string, remote: string): string[] {
  return [`put -r ${quote(local)} ${quote(remote)}`];
}

export function renamePath(from: string, to: string): string[] {
  return [`rename ${quote(from)} ${quote(to)}`];
}

export function listLong(path: string): string[] {
  return [`ls -ln ${quote(path)}`];
}

/** Sizes from `ls -ln` output: name → bytes. */
export function parseListing(output: string): Map<string, number> {
  const sizes = new Map<string, number>();
  for (const line of output.split('\n')) {
    const match = /^[-dlrwxst]{10}\S*\s+\d+\s+\S+\s+\S+\s+(\d+)\s+\w{3}\s+\d+\s+[\d:]+\s+(.+)$/.exec(line.trim());
    if (match) sizes.set(match[2].split('/').pop() as string, Number(match[1]));
  }
  return sizes;
}

export function removeTree(root: string, files: string[]): string[] {
  const dirs = new Set<string>();
  for (const file of files) {
    const parts = file.split('/');
    for (let index = 1; index < parts.length; index += 1) dirs.add(parts.slice(0, index).join('/'));
  }
  const ordered = [...dirs].sort((a, b) => b.split('/').length - a.split('/').length);
  return [...files.map((file) => `-rm ${quote(`${root}/${file}`)}`), ...ordered.map((dir) => `-rmdir ${quote(`${root}/${dir}`)}`), `-rmdir ${quote(root)}`];
}

/** The server's host keys as known_hosts lines, with the SHA-256 fingerprint a person compares against the server. */
export async function scanHostKeys(host: string, port: number): Promise<{ line: string; type: string; fingerprint: string }[]> {
  const result = await run('ssh-keyscan', ['-T', '10', '-p', String(port), host], { timeoutMs: 20_000 });
  return result.stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => {
      const [, type, key] = line.split(/\s+/);
      const fingerprint = `SHA256:${createHash('sha256').update(Buffer.from(key ?? '', 'base64')).digest('base64').replace(/=+$/, '')}`;
      return { line, type: type ?? '?', fingerprint };
    });
}
