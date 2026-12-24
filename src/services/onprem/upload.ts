import { z } from 'zod';
import { BUNDLE_MAX, MANIFEST_MAX } from './releases';
import type { ReleaseFiles } from './releases';

const BASE64 = /^[A-Za-z0-9+/\s]*={0,2}\s*$/;
export const UPLOAD_MAX = Math.ceil((BUNDLE_MAX * 4) / 3) + MANIFEST_MAX * 2 + 65_536;

const uploadSchema = z.object({
  manifest: z.string().min(1).max(Math.ceil((MANIFEST_MAX * 4) / 3) + 1024).regex(BASE64),
  signature: z.string().min(1).max(1024).regex(BASE64),
  bundle: z.string().regex(BASE64).nullable().optional(),
});

export function readUpload(body: Buffer): ReleaseFiles | null {
  let raw: unknown;
  try {
    raw = JSON.parse(body.toString('utf8'));
  } catch {
    return null;
  }
  const parsed = uploadSchema.safeParse(raw);
  if (!parsed.success) return null;
  return {
    manifest: Buffer.from(parsed.data.manifest, 'base64').toString('utf8'),
    signature: parsed.data.signature.replace(/\s+/g, ''),
    bundle: parsed.data.bundle ? new Uint8Array(Buffer.from(parsed.data.bundle, 'base64')) : null,
  };
}
