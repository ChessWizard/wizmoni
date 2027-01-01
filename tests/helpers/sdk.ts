import { readFileSync } from 'node:fs';
import type { Connection } from '@/core/sdk/integrate';
import type { HeadlessPart, SdkManifest, SdkOperation, ServerPart, WidgetPart } from '@/core/sdk/manifest';
import { partOf, readManifest } from '@/core/sdk/manifest';

export const rawManifest = (): Record<string, unknown> => JSON.parse(readFileSync('public/wizmoni-sdk/manifest.json', 'utf8')) as Record<string, unknown>;

/** What the version that ships with wizmoni says about itself. */
export const manifest = readManifest(rawManifest()) as SdkManifest;
export const chat = partOf(manifest, 'bots', 'chat') as WidgetPart;
export const own = partOf(manifest, 'bots', 'own') as HeadlessPart;
export const serverPart = (id: string) => partOf(manifest, 'bots', id) as ServerPart;

export function operationOf(part: string, id: string): SdkOperation {
  const found = serverPart(part).operations.find((item) => item.id === id);
  if (!found) throw new Error(`${part} has no ${id}`);
  return found;
}

export const CONNECTION: Connection = { apiUrl: 'https://api.acme.test', bot: 'bot_1', publishableKey: 'wzpk_test' };
