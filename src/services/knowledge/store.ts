import { Prisma } from '@prisma/client';
import { chunkMarkdown, passageOf } from '@/core/knowledge/chunk';
import { closeEnough, modelOf } from '@/core/knowledge/embeddings';
import { cosine, excerpt, fuse, lexicalScore, terms } from '@/core/knowledge/rank';
import { describeError } from '@/core/format/errors';
import { prisma } from '@/services/db/client';
import { embeddingSettings } from '@/services/settings/settings';
import type { Embedder } from './embedder';
import { embedderFor } from './embedder';

export interface KnowledgeDocument {
  owner: string;
  sourceId?: string | null;
  docKey: string;
  url: string;
  title: string;
  language?: string | null;
  markdown: string;
}

export interface KnowledgeHit {
  id: string;
  owner: string;
  sourceId: string | null;
  docKey: string;
  url: string;
  title: string;
  language: string | null;
  excerpt: string;
  text: string;
  score: number;
  via: 'semantic' | 'lexical' | 'both';
}

interface Row {
  id: string;
  owner: string;
  sourceId: string | null;
  docKey: string;
  url: string;
  title: string;
  language: string | null;
  text: string;
}

const LEXICAL_ROWS = 400;
const SEMANTIC_ROWS = 40;
const VECTOR_CACHE_MS = 30_000;
const EXTENSION_CACHE_MS = 300_000;

interface Cache {
  pgvector: { value: boolean; at: number } | null;
  vectors: Map<string, { at: number; rows: { id: string; embedding: number[] }[] }>;
}

const cache: Cache = ((globalThis as { __wizmoniKnowledge?: Cache }).__wizmoniKnowledge ??= { pgvector: null, vectors: new Map() });

export function forgetKnowledgeCache(): void {
  cache.vectors.clear();
  cache.pgvector = null;
}

export async function hasPgvector(): Promise<boolean> {
  if (cache.pgvector && Date.now() - cache.pgvector.at < EXTENSION_CACHE_MS) return cache.pgvector.value;
  const rows = await prisma.$queryRaw<{ present: boolean }[]>`SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') AS present`.catch(() => [{ present: false }]);
  const value = Boolean(rows[0]?.present);
  cache.pgvector = { value, at: Date.now() };
  return value;
}

export async function indexDocument(document: KnowledgeDocument, embedder?: Embedder | null): Promise<{ chunks: number; embedded: number }> {
  const chunks = chunkMarkdown(document.markdown, { title: document.title });
  const existing = await prisma.knowledgeChunk.findMany({ where: { owner: document.owner, docKey: document.docKey }, select: { id: true, position: true, hash: true, model: true } });
  const byPosition = new Map(existing.map((row) => [row.position, row]));
  const chosen = embedder === undefined ? await embedderFor().catch(() => null) : embedder;
  const stale = chunks.filter((chunk) => {
    const row = byPosition.get(chunk.position);
    return !row || row.hash !== chunk.hash || (chosen && row.model !== chosen.model);
  });
  let vectors: number[][] = [];
  let embedError: string | null = null;
  if (chosen && stale.length) {
    try {
      vectors = await chosen.embed(stale.map((chunk) => passageOf(document.title, chunk)), 'passage');
    } catch (error) {
      embedError = describeError(error);
    }
  }
  const vectorOf = new Map(stale.map((chunk, index) => [chunk.position, vectors[index]]));
  await prisma.$transaction([
    ...stale.map((chunk) => {
      const embedding = vectorOf.get(chunk.position);
      const data = {
        sourceId: document.sourceId ?? null,
        url: document.url,
        title: chunk.heading && chunk.heading !== document.title ? `${document.title} › ${chunk.heading}` : document.title,
        language: document.language ?? null,
        text: chunk.text,
        hash: chunk.hash,
        embedding: embedding ?? [],
        model: embedding && chosen ? chosen.model : null,
      };
      return prisma.knowledgeChunk.upsert({
        where: { owner_docKey_position: { owner: document.owner, docKey: document.docKey, position: chunk.position } },
        create: { owner: document.owner, docKey: document.docKey, position: chunk.position, ...data },
        update: data,
      });
    }),
    prisma.knowledgeChunk.updateMany({ where: { owner: document.owner, docKey: document.docKey }, data: { url: document.url, language: document.language ?? null } }),
    prisma.knowledgeChunk.deleteMany({ where: { owner: document.owner, docKey: document.docKey, position: { gte: chunks.length } } }),
  ]);
  cache.vectors.clear();
  if (embedError) throw new Error(embedError);
  return { chunks: chunks.length, embedded: vectors.length };
}

export async function removeDocuments(owner: string, keep?: readonly string[]): Promise<number> {
  const result = await prisma.knowledgeChunk.deleteMany({ where: { owner, ...(keep ? { docKey: { notIn: [...keep] } } : {}) } });
  cache.vectors.clear();
  return result.count;
}

export async function embedStale(limit = 256): Promise<{ embedded: number; model: string | null }> {
  const embedder = await embedderFor().catch(() => null);
  if (!embedder) return { embedded: 0, model: null };
  const rows = await prisma.knowledgeChunk.findMany({
    where: { OR: [{ model: null }, { model: { not: embedder.model } }] },
    select: { id: true, title: true, text: true },
    orderBy: { updatedAt: 'asc' },
    take: limit,
  });
  if (!rows.length) return { embedded: 0, model: embedder.model };
  const vectors = await embedder.embed(rows.map((row) => `${row.title}\n\n${row.text}`), 'passage');
  await prisma.$transaction(rows.map((row, index) => prisma.knowledgeChunk.update({ where: { id: row.id }, data: { embedding: vectors[index], model: embedder.model } })));
  cache.vectors.clear();
  return { embedded: rows.length, model: embedder.model };
}

async function lexical(owners: readonly string[], query: string, language: string | null): Promise<(Row & { score: number })[]> {
  const words = terms(query);
  if (!words.length) return [];
  const patterns = words.map((word) => `%${word.replace(/[\\%_]/g, (match) => `\\${match}`)}%`);
  const rows = await prisma.$queryRaw<Row[]>`
    SELECT "id", "owner", "sourceId", "docKey", "url", "title", "language", "text"
    FROM "KnowledgeChunk"
    WHERE "owner" = ANY(${[...owners]}::text[])
      AND ("text" ILIKE ANY(${patterns}::text[]) OR "title" ILIKE ANY(${patterns}::text[]))
    LIMIT ${LEXICAL_ROWS}`;
  return rows
    .map((row) => ({ ...row, score: lexicalScore(words, row.text, row.title) + (language && row.language === language ? 0.5 : 0) }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score);
}

async function vectorsFor(owners: readonly string[], model: string): Promise<{ id: string; embedding: number[] }[]> {
  const key = `${model}|${[...owners].sort().join(',')}`;
  const hit = cache.vectors.get(key);
  if (hit && Date.now() - hit.at < VECTOR_CACHE_MS) return hit.rows;
  const rows = await prisma.knowledgeChunk.findMany({ where: { owner: { in: [...owners] }, model }, select: { id: true, embedding: true } });
  cache.vectors.set(key, { at: Date.now(), rows });
  return rows;
}

async function semantic(owners: readonly string[], query: string): Promise<(Row & { score: number })[]> {
  const embedder = await embedderFor().catch(() => null);
  if (!embedder) return [];
  const [vector] = await embedder.embed([query], 'query');
  if (!vector?.length) return [];
  if (await hasPgvector()) {
    const literal = `[${vector.join(',')}]`;
    try {
      return await prisma.$queryRaw<(Row & { score: number })[]>`
        SELECT "id", "owner", "sourceId", "docKey", "url", "title", "language", "text",
               1 - (("embedding")::vector <=> ${literal}::vector) AS "score"
        FROM "KnowledgeChunk"
        WHERE "owner" = ANY(${[...owners]}::text[]) AND "model" = ${embedder.model} AND cardinality("embedding") = ${vector.length}
        ORDER BY ("embedding")::vector <=> ${literal}::vector
        LIMIT ${SEMANTIC_ROWS}`;
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError || error instanceof Prisma.PrismaClientUnknownRequestError)) throw error;
      cache.pgvector = { value: false, at: Date.now() };
    }
  }
  const scored = (await vectorsFor(owners, embedder.model))
    .map((row) => ({ id: row.id, score: cosine(vector, row.embedding) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, SEMANTIC_ROWS);
  if (!scored.length) return [];
  const rows = await prisma.knowledgeChunk.findMany({ where: { id: { in: scored.map((row) => row.id) } }, select: { id: true, owner: true, sourceId: true, docKey: true, url: true, title: true, language: true, text: true } });
  const byId = new Map(rows.map((row) => [row.id, row]));
  return scored.flatMap((row) => {
    const found = byId.get(row.id);
    return found ? [{ ...found, score: row.score }] : [];
  });
}

export async function searchKnowledge(input: { owners: readonly string[]; query: string; limit?: number; language?: string | null }): Promise<KnowledgeHit[]> {
  const query = input.query.trim().slice(0, 500);
  if (!query || !input.owners.length) return [];
  const limit = Math.min(Math.max(input.limit ?? 6, 1), 20);
  const settings = await embeddingSettings();
  const [words, meaning] = await Promise.all([lexical(input.owners, query, input.language ?? null), semantic(input.owners, query).catch(() => [])]);
  const close = closeEnough(meaning, modelOf(settings));
  const wordIds = new Set(words.map((row) => row.id));
  const meaningIds = new Set(close.map((row) => row.id));
  const queryTerms = terms(query);
  return fuse<Row & { score: number }>([words, close], (row) => row.id, [1, settings.semanticWeight])
    .slice(0, limit)
    .map(({ item, score }) => ({
      id: item.id,
      owner: item.owner,
      sourceId: item.sourceId,
      docKey: item.docKey,
      url: item.url,
      title: item.title,
      language: item.language,
      text: item.text,
      excerpt: excerpt(item.text, queryTerms),
      score: Math.round(score * 10000) / 10000,
      via: wordIds.has(item.id) && meaningIds.has(item.id) ? 'both' : meaningIds.has(item.id) ? 'semantic' : 'lexical',
    }));
}

export async function knowledgeStats(owners: readonly string[]): Promise<{ chunks: number; embedded: number; model: string | null }> {
  const settings = await embeddingSettings();
  const embedder = await embedderFor(settings).catch(() => null);
  const [chunks, embedded] = await Promise.all([
    prisma.knowledgeChunk.count({ where: { owner: { in: [...owners] } } }),
    embedder ? prisma.knowledgeChunk.count({ where: { owner: { in: [...owners] }, model: embedder.model } }) : Promise.resolve(0),
  ]);
  return { chunks, embedded, model: embedder?.model ?? null };
}
