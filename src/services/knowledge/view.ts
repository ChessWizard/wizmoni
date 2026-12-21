import type { EmbeddingProvider } from '@/core/knowledge/embeddings';
import { EMBEDDING_MODELS, modelKey, modelOf } from '@/core/knowledge/embeddings';
import { prisma } from '@/services/db/client';
import { embeddingSettings, maskedEmbeddingKey } from '@/services/settings/settings';
import type { LocalModelState } from './embedder';
import { localModelState, modelsDir } from './embedder';
import { hasPgvector } from './store';

export interface SearchView {
  provider: EmbeddingProvider;
  model: string | null;
  semanticWeight: number;
  keyHint: string | null;
  models: { id: string; provider: string; dimensions: number }[];
  local: LocalModelState & { dir: string };
  pgvector: boolean;
  chunks: number;
  embedded: number;
  activeModel: string | null;
}

export async function searchView(): Promise<SearchView> {
  const settings = await embeddingSettings();
  const model = modelOf(settings);
  const active = model ? modelKey(model) : null;
  const [local, pgvector, chunks, embedded] = await Promise.all([
    localModelState(),
    hasPgvector(),
    prisma.knowledgeChunk.count(),
    active ? prisma.knowledgeChunk.count({ where: { model: active } }) : Promise.resolve(0),
  ]);
  return {
    provider: settings.provider,
    model: model?.id ?? null,
    semanticWeight: settings.semanticWeight,
    keyHint: maskedEmbeddingKey(settings),
    models: EMBEDDING_MODELS.map((item) => ({ id: item.id, provider: item.provider, dimensions: item.dimensions })),
    local: { ...local, dir: modelsDir() },
    pgvector,
    chunks,
    embedded,
    activeModel: active,
  };
}
