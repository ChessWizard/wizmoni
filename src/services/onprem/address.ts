import { z } from 'zod';
import { prisma } from '@/services/db/client';
import { cleanPublicUrl, publicUrl } from '@/services/paths';
import { OnpremError } from './errors';

const KEY = 'onprem';
const stored = z.object({ address: z.string().max(300).default('') });

async function saved(): Promise<string> {
  const row = await prisma.setting.findUnique({ where: { key: KEY } }).catch(() => null);
  const parsed = stored.safeParse(row?.value ?? {});
  return parsed.success ? parsed.data.address : '';
}

export async function serverAddress(): Promise<{ address: string | null; own: string }> {
  const own = await saved();
  return { address: own || (publicUrl() ?? null), own };
}

export async function saveServerAddress(input: string): Promise<string> {
  const address = input.trim() ? (cleanPublicUrl(input) ?? '') : '';
  if (address) {
    let url: URL;
    try {
      url = new URL(address);
    } catch {
      throw new OnpremError('products.error.address');
    }
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.search || url.hash || url.username || (url.protocol !== 'https:' && !local)) throw new OnpremError('products.error.address');
  }
  const value = { address };
  await prisma.setting.upsert({ where: { key: KEY }, create: { key: KEY, value }, update: { value } });
  return address;
}
