import nacl from 'tweetnacl';
import { blake2b } from '@/core/environments/blake2b';

export function sealBox(message: string, publicKey: string): string {
  const recipient = Uint8Array.from(Buffer.from(publicKey, 'base64'));
  const pair = nacl.box.keyPair();
  const nonce = blake2b(Buffer.concat([pair.publicKey, recipient]), nacl.box.nonceLength);
  const box = nacl.box(Uint8Array.from(Buffer.from(message, 'utf8')), nonce, recipient, pair.secretKey);
  return Buffer.concat([pair.publicKey, box]).toString('base64');
}

export function openSealedBox(sealed: string, publicKey: Uint8Array, secretKey: Uint8Array): string | null {
  const bytes = Buffer.from(sealed, 'base64');
  const from = Uint8Array.from(bytes.subarray(0, nacl.box.publicKeyLength));
  const nonce = blake2b(Buffer.concat([from, publicKey]), nacl.box.nonceLength);
  const opened = nacl.box.open(Uint8Array.from(bytes.subarray(nacl.box.publicKeyLength)), nonce, from, secretKey);
  return opened ? Buffer.from(opened).toString('utf8') : null;
}
