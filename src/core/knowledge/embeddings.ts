import { z } from 'zod';

export const EMBEDDING_PROVIDERS = ['local', 'voyage', 'openai', 'off'] as const;
export type EmbeddingProvider = (typeof EMBEDDING_PROVIDERS)[number];

export interface EmbeddingModel {
  id: string;
  provider: Exclude<EmbeddingProvider, 'off'>;
  label: string;
  dimensions: number;
  multilingual: boolean;
  floor: number;
  margin: number;
}

export const EMBEDDING_MODELS: readonly EmbeddingModel[] = [
  { id: 'multilingual-e5-small', provider: 'local', label: 'multilingual-e5-small', dimensions: 384, multilingual: true, floor: 0.8, margin: 0.06 },
  { id: 'voyage-3.5-lite', provider: 'voyage', label: 'voyage-3.5-lite', dimensions: 1024, multilingual: true, floor: 0.3, margin: 0.2 },
  { id: 'voyage-3.5', provider: 'voyage', label: 'voyage-3.5', dimensions: 1024, multilingual: true, floor: 0.3, margin: 0.2 },
  { id: 'voyage-multilingual-2', provider: 'voyage', label: 'voyage-multilingual-2', dimensions: 1024, multilingual: true, floor: 0.3, margin: 0.2 },
  { id: 'text-embedding-3-small', provider: 'openai', label: 'text-embedding-3-small', dimensions: 1536, multilingual: true, floor: 0.3, margin: 0.2 },
  { id: 'text-embedding-3-large', provider: 'openai', label: 'text-embedding-3-large', dimensions: 3072, multilingual: true, floor: 0.3, margin: 0.2 },
];

export const DEFAULT_MODEL: Record<Exclude<EmbeddingProvider, 'off'>, string> = {
  local: 'multilingual-e5-small',
  voyage: 'voyage-3.5-lite',
  openai: 'text-embedding-3-small',
};

export const LOCAL_MODEL_FILES = {
  model: 'onnx/model_quantized.onnx',
  tokenizer: 'tokenizer.json',
  config: 'tokenizer_config.json',
} as const;

export const LOCAL_MODEL_REPO = 'Xenova/multilingual-e5-small';
export const LOCAL_MODEL_BASE = `https://huggingface.co/${LOCAL_MODEL_REPO}/resolve/main`;

export const embeddingSettingsSchema = z.object({
  provider: z.enum(EMBEDDING_PROVIDERS).default('local'),
  model: z.string().max(80).nullable().default(null),
  apiKey: z.string().nullable().default(null),
  semanticWeight: z.number().min(0).max(3).default(1),
});
export type EmbeddingSettings = z.infer<typeof embeddingSettingsSchema>;

export function modelOf(settings: Pick<EmbeddingSettings, 'provider' | 'model'>): EmbeddingModel | null {
  if (settings.provider === 'off') return null;
  const wanted = settings.model ?? DEFAULT_MODEL[settings.provider];
  return EMBEDDING_MODELS.find((model) => model.provider === settings.provider && model.id === wanted) ?? EMBEDDING_MODELS.find((model) => model.id === DEFAULT_MODEL[settings.provider as Exclude<EmbeddingProvider, 'off'>]) ?? null;
}

export function modelKey(model: EmbeddingModel): string {
  return `${model.provider}:${model.id}`;
}

export function closeEnough<T extends { score: number }>(rows: readonly T[], model: Pick<EmbeddingModel, 'floor' | 'margin'> | null): T[] {
  if (!rows.length) return [];
  const floor = model?.floor ?? 0.3;
  const margin = model?.margin ?? 0.2;
  const top = Math.max(...rows.map((row) => row.score));
  return rows.filter((row) => row.score >= floor && row.score >= top - margin);
}

export function e5Input(text: string, kind: 'query' | 'passage'): string {
  return `${kind}: ${text.replace(/\s+/g, ' ').trim()}`;
}

export function meanPool(hidden: Float32Array, mask: readonly number[], offset: number, length: number, width: number): number[] {
  const out = new Array<number>(width).fill(0);
  let count = 0;
  for (let token = 0; token < length; token += 1) {
    if (!mask[token]) continue;
    count += 1;
    const base = (offset + token) * width;
    for (let dim = 0; dim < width; dim += 1) out[dim] += hidden[base + dim];
  }
  if (!count) return out;
  let norm = 0;
  for (let dim = 0; dim < width; dim += 1) {
    out[dim] /= count;
    norm += out[dim] * out[dim];
  }
  norm = Math.sqrt(norm) || 1;
  return out.map((value) => value / norm);
}
