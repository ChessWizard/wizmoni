import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { backupOverdue, runsToKeep, runsToPrune } from '@/core/backups/types';
import { decryptFile, encryptFile, sha256File } from '@/services/backups/crypto';
import { CHECKSUMS, MANIFEST, RESTORE, packageBackup, setFiles } from '@/services/backups/package';
import { listLong, mkdirAll, parseListing, putTree, removeTree, renamePath } from '@/services/backups/sftp';

const DAY = 86_400_000;
const dirs: string[] = [];

async function scratch(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'wizmoni-backup-test-'));
  dirs.push(dir);
  return dir;
}

afterAll(async () => {
  for (const dir of dirs) await rm(dir, { recursive: true, force: true });
});

function opensslAvailable(): boolean {
  try {
    execFileSync('openssl', ['version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

describe('retention (grandfather-father-son)', () => {
  const start = Date.UTC(2026, 0, 1, 2);
  const runs = Array.from({ length: 120 }, (_, index) => ({ id: `r${index}`, startedAt: start + index * DAY, status: 'SUCCEEDED' }));

  it('keeps the newest few, then one per day, week and month', () => {
    const keep = runsToKeep(runs, { keepLast: 3, daily: 7, weekly: 4, monthly: 3 });
    const ids = [...keep].map((run) => run.id);
    expect(ids).toContain('r119');
    expect(ids).toContain('r113');
    expect(ids).not.toContain('r112');
    expect(keep.size).toBeLessThan(20);
    const months = new Set([...keep].map((run) => new Date(run.startedAt).toISOString().slice(0, 7)));
    expect(months.size).toBeGreaterThanOrEqual(3);
  });

  it('never prunes a failed run or the newest success', () => {
    const mixed = [...runs.slice(0, 5), { id: 'failed', startedAt: start + 10 * DAY, status: 'FAILED' }];
    const pruned = runsToPrune(mixed, { keepLast: 1, daily: 0, weekly: 0, monthly: 0 }).map((run) => run.id);
    expect(pruned).not.toContain('failed');
    expect(pruned).not.toContain('r4');
    expect(pruned).toEqual(['r3', 'r2', 'r1', 'r0']);
  });

  it('calls a policy overdue after two missed intervals and ten minutes', () => {
    const now = Date.UTC(2026, 5, 1);
    expect(backupOverdue(now - 129 * 60_000, 0, 60, now)).toBe(false);
    expect(backupOverdue(now - 131 * 60_000, 0, 60, now)).toBe(true);
    expect(backupOverdue(null, now - 10 * 60_000, 60, now)).toBe(false);
  });
});

describe('encryption', () => {
  it('round-trips a file and produces something openssl can read back', async () => {
    const dir = await scratch();
    const plain = join(dir, 'stream.bin');
    await writeFile(plain, Buffer.from('wizmoni backup payload '.repeat(500)));
    await encryptFile(plain, `${plain}.enc`, 'correct horse battery staple');
    await decryptFile(`${plain}.enc`, join(dir, 'back.bin'), 'correct horse battery staple');
    expect(await sha256File(join(dir, 'back.bin'))).toBe(await sha256File(plain));
    await expect(decryptFile(`${plain}.enc`, join(dir, 'wrong.bin'), 'not the passphrase at all')).rejects.toThrow();
    if (opensslAvailable()) {
      execFileSync('openssl', ['enc', '-d', '-aes-256-cbc', '-pbkdf2', '-iter', '200000', '-md', 'sha256', '-in', `${plain}.enc`, '-out', join(dir, 'openssl.bin'), '-pass', 'pass:correct horse battery staple']);
      expect(await sha256File(join(dir, 'openssl.bin'))).toBe(await sha256File(plain));
    }
  });

  it('packages a set with a manifest, checksums and restore steps', async () => {
    const dir = await scratch();
    await mkdir(join(dir, 'orders'), { recursive: true });
    await writeFile(join(dir, 'orders', 'backup.json'), '{"config":{}}');
    await writeFile(join(dir, 'orders', 'stream.tar.s2'), 'binary-ish');
    const manifest = await packageBackup(
      dir,
      { createdAt: '2026-12-02T10:00:00Z', project: 'demo', resource: 'nats', policy: 'nightly', strategy: 'nats-stream-backup', items: [{ name: 'orders', restoreCommand: 'nats stream restore ./orders' }] },
      'correct horse battery staple',
    );
    expect(manifest.encrypted).toBe(true);
    expect(manifest.files.map((file) => file.path).sort()).toEqual(['orders/backup.json.enc', 'orders/stream.tar.s2.enc']);
    expect(setFiles(manifest)).toEqual(expect.arrayContaining([MANIFEST, CHECKSUMS, RESTORE]));
    const sums = await readFile(join(dir, CHECKSUMS), 'utf8');
    for (const file of manifest.files) {
      expect(sums).toContain(`${file.sha256}  ${file.path}`);
      expect(await sha256File(join(dir, file.path))).toBe(file.sha256);
    }
    const restore = await readFile(join(dir, RESTORE), 'utf8');
    expect(restore).toContain('sha256sum -c SHA256SUMS');
    expect(restore).toContain('nats stream restore ./orders');
  });
});

describe('sftp batches', () => {
  it('builds the commands for an atomic delivery', () => {
    expect(mkdirAll('/srv/backups/wizmoni')).toEqual(['-mkdir "/srv"', '-mkdir "/srv/backups"', '-mkdir "/srv/backups/wizmoni"']);
    expect(mkdirAll('backups/a')).toEqual(['-mkdir "backups"', '-mkdir "backups/a"']);
    expect(putTree('/tmp/set', 'backups/x.partial')).toEqual(['put -r "/tmp/set" "backups/x.partial"']);
    expect(renamePath('a.partial', 'a')).toEqual(['rename "a.partial" "a"']);
    expect(listLong('dir with "quote"')).toEqual(['ls -ln "dir with \\"quote\\""']);
  });

  it('reads sizes from ls -ln', () => {
    const output = [
      'sftp> ls -ln "backups/demo"',
      '-rw-r--r--    1 1000     1000         1234 Dec  2 10:00 backups/demo/manifest.json',
      '-rw-r--r--    1 1000     1000     52428800 Dec  2 10:00 backups/demo/orders/stream.tar.s2.enc',
      'drwxr-xr-x    2 1000     1000         4096 Dec  2 10:00 backups/demo/orders',
    ].join('\n');
    const sizes = parseListing(output);
    expect(sizes.get('manifest.json')).toBe(1234);
    expect(sizes.get('stream.tar.s2.enc')).toBe(52_428_800);
  });

  it('removes files before the folders that hold them, deepest first', () => {
    expect(removeTree('backups/set', ['a/b/one.enc', 'a/two.enc', 'manifest.json'])).toEqual([
      '-rm "backups/set/a/b/one.enc"',
      '-rm "backups/set/a/two.enc"',
      '-rm "backups/set/manifest.json"',
      '-rmdir "backups/set/a/b"',
      '-rmdir "backups/set/a"',
      '-rmdir "backups/set"',
    ]);
  });
});
