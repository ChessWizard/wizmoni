import Anthropic from '@anthropic-ai/sdk';
import { createHash } from 'node:crypto';
import type { ModelOption } from '@/core/claude/models';
import { KNOWN_MODELS } from '@/core/claude/models';
import { anthropicKey } from '@/services/settings/settings';

/**
 * The models to offer in Settings. With an API key, the ones that key can use, read from
 * the Models API and kept for ten minutes; without one, a short list of current models.
 * Any other id can still be typed in.
 */
const cache: { at: number; key: string; value: ModelOption[] } = { at: 0, key: '', value: [] };

export async function modelOptions(): Promise<{ source: 'api' | 'known'; models: ModelOption[] }> {
  const { key } = await anthropicKey();
  if (!key) return { source: 'known', models: [...KNOWN_MODELS] };
  const fingerprint = createHash('sha256').update(key).digest('hex');
  if (cache.key === fingerprint && Date.now() - cache.at < 600_000 && cache.value.length) return { source: 'api', models: cache.value };
  try {
    const client = new Anthropic({ apiKey: key });
    const models: ModelOption[] = [];
    for await (const model of client.models.list({ limit: 100 })) {
      models.push({ id: model.id, name: model.display_name });
      if (models.length >= 100) break;
    }
    if (!models.length) return { source: 'known', models: [...KNOWN_MODELS] };
    cache.at = Date.now();
    cache.key = fingerprint;
    cache.value = models;
    return { source: 'api', models };
  } catch {
    return { source: 'known', models: [...KNOWN_MODELS] };
  }
}
