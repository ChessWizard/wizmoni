import { createCipheriv, createDecipheriv, createHash, pbkdf2Sync, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { open } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';

/**
 * Backup encryption in OpenSSL's own `enc` format, so a backup opens without wizmoni:
 *
 *   openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -md sha256 -in FILE.enc -out FILE -pass env:WIZMONI_BACKUP_KEY
 *
 * The file is `Salted__`, an 8-byte salt and the AES-256-CBC ciphertext; key and IV come from
 * PBKDF2-HMAC-SHA256 over the passphrase and salt. Integrity is checked separately: the
 * manifest records SHA-256 of both the stored and the decrypted file.
 */
export const ENCRYPTION_ITERATIONS = 200_000;
export const ENCRYPTED_SUFFIX = '.enc';
const MAGIC = Buffer.from('Salted__');

function derive(passphrase: string, salt: Buffer): { key: Buffer; iv: Buffer } {
  const material = pbkdf2Sync(passphrase, salt, ENCRYPTION_ITERATIONS, 48, 'sha256');
  return { key: material.subarray(0, 32), iv: material.subarray(32, 48) };
}

export async function encryptFile(source: string, target: string, passphrase: string): Promise<void> {
  const salt = randomBytes(8);
  const { key, iv } = derive(passphrase, salt);
  const output = createWriteStream(target, { mode: 0o600 });
  output.write(Buffer.concat([MAGIC, salt]));
  await pipeline(createReadStream(source), createCipheriv('aes-256-cbc', key, iv), output);
}

export async function decryptFile(source: string, target: string, passphrase: string): Promise<void> {
  const handle = await open(source, 'r');
  const header = Buffer.alloc(16);
  await handle.read(header, 0, 16, 0);
  await handle.close();
  if (!header.subarray(0, 8).equals(MAGIC)) throw new Error('Not an encrypted wizmoni backup file.');
  const { key, iv } = derive(passphrase, header.subarray(8, 16));
  await pipeline(createReadStream(source, { start: 16 }), createDecipheriv('aes-256-cbc', key, iv), createWriteStream(target, { mode: 0o600 }));
}

export async function sha256File(path: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(
    createReadStream(path),
    new Transform({
      transform(chunk, _encoding, done) {
        hash.update(chunk);
        done();
      },
    }),
  );
  return hash.digest('hex');
}

export function restoreDecryptCommand(file: string): string {
  return `openssl enc -d -aes-256-cbc -pbkdf2 -iter ${ENCRYPTION_ITERATIONS} -md sha256 -in ${file} -out ${file.replace(/\.enc$/, '')} -pass env:WIZMONI_BACKUP_KEY`;
}
