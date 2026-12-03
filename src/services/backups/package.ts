import { readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { ENCRYPTED_SUFFIX, ENCRYPTION_ITERATIONS, encryptFile, sha256File } from './crypto';

/**
 * Turns the files a strategy produced into a self-describing backup set: each file encrypted
 * when the target asks for it, a `manifest.json` with sizes and SHA-256 of what is stored and
 * of what it decrypts to, a `SHA256SUMS` that `sha256sum -c` checks without wizmoni, and a
 * `RESTORE.txt` with the exact commands to bring it back.
 */
export interface ManifestFile {
  path: string;
  bytes: number;
  sha256: string;
  encrypted: boolean;
  plainSha256: string;
}

export interface BackupManifest {
  format: 'wizmoni-backup/1';
  createdAt: string;
  project: string;
  resource: string;
  policy: string;
  strategy: string;
  encrypted: boolean;
  items: { name: string; restoreCommand?: string }[];
  files: ManifestFile[];
}

export const MANIFEST = 'manifest.json';
export const CHECKSUMS = 'SHA256SUMS';
export const RESTORE = 'RESTORE.txt';

export async function filesUnder(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await filesUnder(full)));
    else out.push(full);
  }
  return out;
}

function restoreText(manifest: BackupManifest): string {
  const lines = [
    `wizmoni backup of ${manifest.resource} (${manifest.project}), policy "${manifest.policy}", taken ${manifest.createdAt}.`,
    '',
    '1. Copy this whole folder to a machine with the nats CLI and network access to the NATS server.',
    '2. Check that nothing was damaged or changed:',
    '     sha256sum -c SHA256SUMS        (on macOS: shasum -a 256 -c SHA256SUMS)',
  ];
  if (manifest.encrypted) {
    lines.push(
      '3. Decrypt every file with the target\'s passphrase (keep it outside wizmoni):',
      '     export WIZMONI_BACKUP_KEY=\'<passphrase>\'',
      `     for f in $(find . -name '*${ENCRYPTED_SUFFIX}'); do openssl enc -d -aes-256-cbc -pbkdf2 -iter ${ENCRYPTION_ITERATIONS} -md sha256 -in "$f" -out "${'$'}{f%.enc}" -pass env:WIZMONI_BACKUP_KEY && rm "$f"; done`,
      '   manifest.json lists the SHA-256 each decrypted file must have (plainSha256).',
    );
  }
  lines.push(`${manifest.encrypted ? '4' : '3'}. Restore each item, pointing NATS_URL (and credentials) at the target server:`);
  for (const item of manifest.items) if (item.restoreCommand) lines.push(`     ${item.restoreCommand}`);
  lines.push('', 'A stream that still exists must be deleted or renamed first; nats stream restore refuses to overwrite one.');
  return `${lines.join('\n')}\n`;
}

export async function packageBackup(
  dir: string,
  manifest: Omit<BackupManifest, 'format' | 'files' | 'encrypted'>,
  passphrase: string | null,
): Promise<BackupManifest> {
  const files: ManifestFile[] = [];
  for (const file of await filesUnder(dir)) {
    const plainSha256 = await sha256File(file);
    let stored = file;
    if (passphrase) {
      stored = `${file}${ENCRYPTED_SUFFIX}`;
      await encryptFile(file, stored, passphrase);
      await rm(file);
    }
    files.push({
      path: relative(dir, stored).split('\\').join('/'),
      bytes: (await stat(stored)).size,
      sha256: passphrase ? await sha256File(stored) : plainSha256,
      encrypted: Boolean(passphrase),
      plainSha256,
    });
  }
  const full: BackupManifest = { format: 'wizmoni-backup/1', ...manifest, encrypted: Boolean(passphrase), files };
  await writeFile(join(dir, MANIFEST), `${JSON.stringify(full, null, 2)}\n`);
  await writeFile(join(dir, CHECKSUMS), files.map((file) => `${file.sha256}  ${file.path}`).join('\n') + '\n');
  await writeFile(join(dir, RESTORE), restoreText(full));
  return full;
}

/** Every file a backup set holds, its own descriptions included, relative to its root. */
export function setFiles(manifest: BackupManifest): string[] {
  return [...manifest.files.map((file) => file.path), CHECKSUMS, RESTORE, MANIFEST];
}
