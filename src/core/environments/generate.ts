export const GENERATE_STYLES = ['password', 'hex', 'base64', 'base64url'] as const;
export type GenerateStyle = (typeof GENERATE_STYLES)[number];

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789-_.~';

export function bytesNeeded(style: GenerateStyle, length: number): number {
  return style === 'password' ? length * 2 : length;
}

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function formatRandom(bytes: Uint8Array, style: GenerateStyle, length: number): string {
  if (style === 'hex') return Array.from(bytes.slice(0, length), (byte) => byte.toString(16).padStart(2, '0')).join('');
  if (style === 'base64') return base64(bytes.slice(0, length));
  if (style === 'base64url') return base64(bytes.slice(0, length)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const limit = 256 - (256 % ALPHABET.length);
  let out = '';
  for (const byte of bytes) {
    if (out.length === length) break;
    if (byte < limit) out += ALPHABET[byte % ALPHABET.length];
  }
  return out;
}
