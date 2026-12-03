import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { underHome } from '@/services/paths';

/**
 * Programs such as `nats`, `sftp` and `docker` take keys and certificates as file paths,
 * never as arguments. These files live in a private folder for exactly one command and are
 * removed afterwards, whatever happened.
 */
export async function withSecretFiles<T>(files: Record<string, string | undefined>, work: (paths: Record<string, string>) => Promise<T>): Promise<T> {
  const dir = underHome('tmp', `secrets-${randomUUID()}`);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  try {
    const paths: Record<string, string> = {};
    for (const [name, content] of Object.entries(files)) {
      if (!content) continue;
      const path = join(dir, name);
      await writeFile(path, content.endsWith('\n') ? content : `${content}\n`, { mode: 0o600 });
      paths[name] = path;
    }
    return await work(paths);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
