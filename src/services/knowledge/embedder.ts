import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { EmbeddingModel, EmbeddingSettings } from '@/core/knowledge/embeddings';
import { LOCAL_MODEL_BASE, LOCAL_MODEL_FILES, e5Input, meanPool, modelKey, modelOf } from '@/core/knowledge/embeddings';
import { describeError } from '@/core/format/errors';
import { underHome } from '@/services/paths';
import { embeddingKey, embeddingSettings } from '@/services/settings/settings';

export type EmbedKind = 'query' | 'passage';

export interface Embedded {
  model: string;
  vectors: number[][];
}

export interface LocalModelState {
  status: 'missing' | 'downloading' | 'ready' | 'failed';
  bytes: number;
  total: number;
  error: string | null;
}

interface LocalRuntime {
  run: (texts: string[]) => Promise<number[][]>;
}

interface Store {
  state: LocalModelState;
  loading: Promise<LocalRuntime> | null;
  downloading: Promise<void> | null;
}

const MAX_TOKENS = 512;
const LOCAL_BATCH = 16;
const REMOTE_BATCH = 64;
const REMOTE_TIMEOUT_MS = 30_000;

const store: Store = ((globalThis as { __wizmoniEmbedder?: Store }).__wizmoniEmbedder ??= {
  state: { status: 'missing', bytes: 0, total: 0, error: null },
  loading: null,
  downloading: null,
});

export function modelsDir(): string {
  return process.env.WIZMONI_MODELS_DIR?.trim() || underHome('models');
}

function localDir(): string {
  return join(modelsDir(), 'multilingual-e5-small');
}

function localPath(file: string): string {
  return join(localDir(), file.replace(/\//g, '_'));
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then((info) => info.size > 0, () => false);
}

async function localFilesReady(): Promise<boolean> {
  for (const file of Object.values(LOCAL_MODEL_FILES)) if (!(await exists(localPath(file)))) return false;
  return true;
}

export async function localModelState(): Promise<LocalModelState> {
  if (store.state.status === 'downloading' || store.state.status === 'failed') return { ...store.state };
  return (await localFilesReady()) ? { status: 'ready', bytes: 0, total: 0, error: null } : { ...store.state, status: 'missing' };
}

function modelBase(): string {
  return (process.env.WIZMONI_EMBED_MODEL_URL?.trim() || LOCAL_MODEL_BASE).replace(/\/+$/, '');
}

async function download(file: string): Promise<void> {
  const target = localPath(file);
  if (await exists(target)) return;
  const response = await fetch(`${modelBase()}/${file}`, { redirect: 'follow' });
  if (!response.ok || !response.body) throw new Error(`Downloading ${file} answered ${response.status}.`);
  const total = Number(response.headers.get('content-length') ?? 0);
  store.state.total += total;
  const parts: Uint8Array[] = [];
  const reader = response.body.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    store.state.bytes += value.byteLength;
  }
  const partial = `${target}.part`;
  await writeFile(partial, Buffer.concat(parts));
  await rename(partial, target);
}

export function downloadLocalModel(): Promise<void> {
  if (store.downloading) return store.downloading;
  store.state = { status: 'downloading', bytes: 0, total: 0, error: null };
  store.downloading = (async () => {
    try {
      await mkdir(localDir(), { recursive: true });
      for (const file of [LOCAL_MODEL_FILES.config, LOCAL_MODEL_FILES.tokenizer, LOCAL_MODEL_FILES.model]) await download(file);
      store.state = { status: 'ready', bytes: store.state.bytes, total: store.state.total, error: null };
    } catch (error) {
      store.state = { ...store.state, status: 'failed', error: describeError(error) };
      throw error;
    } finally {
      store.downloading = null;
    }
  })();
  return store.downloading;
}

export async function removeLocalModel(): Promise<void> {
  store.loading = null;
  for (const file of Object.values(LOCAL_MODEL_FILES)) await unlink(localPath(file)).catch(() => undefined);
  store.state = { status: 'missing', bytes: 0, total: 0, error: null };
}

async function loadLocal(): Promise<LocalRuntime> {
  if (!(await localFilesReady())) throw new Error('The local embedding model is not downloaded yet.');
  const ort = await import('onnxruntime-web');
  const { Tokenizer } = await import('@huggingface/tokenizers');
  ort.env.wasm.numThreads = 1;
  const [modelBytes, tokenizerJson, configJson] = await Promise.all([
    readFile(localPath(LOCAL_MODEL_FILES.model)),
    readFile(localPath(LOCAL_MODEL_FILES.tokenizer), 'utf8'),
    readFile(localPath(LOCAL_MODEL_FILES.config), 'utf8'),
  ]);
  const tokenizer = new Tokenizer(JSON.parse(tokenizerJson), JSON.parse(configJson));
  const session = await ort.InferenceSession.create(new Uint8Array(modelBytes.buffer, modelBytes.byteOffset, modelBytes.byteLength));
  const wantsTypes = session.inputNames.includes('token_type_ids');
  const output = session.outputNames.includes('last_hidden_state') ? 'last_hidden_state' : session.outputNames[0];
  const encode = (text: string): number[] => {
    const ids = tokenizer.encode(text).ids;
    return ids.length <= MAX_TOKENS ? ids : [...ids.slice(0, MAX_TOKENS - 1), ids[ids.length - 1]];
  };
  return {
    run: async (texts) => {
      const out: number[][] = [];
      for (let start = 0; start < texts.length; start += LOCAL_BATCH) {
        const batch = texts.slice(start, start + LOCAL_BATCH).map(encode);
        const width = Math.max(...batch.map((ids) => ids.length));
        const ids = new BigInt64Array(batch.length * width);
        const mask = new BigInt64Array(batch.length * width);
        const masks: number[][] = [];
        batch.forEach((tokens, row) => {
          const rowMask = new Array<number>(width).fill(0);
          tokens.forEach((token, column) => {
            ids[row * width + column] = BigInt(token);
            mask[row * width + column] = BigInt(1);
            rowMask[column] = 1;
          });
          masks.push(rowMask);
        });
        const feeds: Record<string, InstanceType<typeof ort.Tensor>> = {
          input_ids: new ort.Tensor('int64', ids, [batch.length, width]),
          attention_mask: new ort.Tensor('int64', mask, [batch.length, width]),
        };
        if (wantsTypes) feeds.token_type_ids = new ort.Tensor('int64', new BigInt64Array(batch.length * width), [batch.length, width]);
        const result = await session.run(feeds);
        const hidden = result[output];
        const dims = hidden.dims;
        const size = Number(dims[dims.length - 1]);
        const data = hidden.data as Float32Array;
        batch.forEach((_tokens, row) => out.push(meanPool(data, masks[row], row * width, width, size)));
      }
      return out;
    },
  };
}

function localRuntime(): Promise<LocalRuntime> {
  if (!store.loading) {
    store.loading = loadLocal().catch((error) => {
      store.loading = null;
      throw error;
    });
  }
  return store.loading;
}

async function remote(url: string, key: string, body: unknown): Promise<unknown> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REMOTE_TIMEOUT_MS),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`The embedding service answered ${response.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

function vectorsOf(payload: unknown): number[][] {
  const data = (payload as { data?: { embedding?: unknown; index?: number }[] }).data;
  if (!Array.isArray(data)) throw new Error('The embedding service returned no vectors.');
  return [...data]
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .map((item) => {
      if (!Array.isArray(item.embedding)) throw new Error('The embedding service returned a malformed vector.');
      return item.embedding as number[];
    });
}

async function runRemote(model: EmbeddingModel, key: string, texts: string[], kind: EmbedKind): Promise<number[][]> {
  const out: number[][] = [];
  for (let start = 0; start < texts.length; start += REMOTE_BATCH) {
    const input = texts.slice(start, start + REMOTE_BATCH);
    const payload =
      model.provider === 'voyage'
        ? await remote('https://api.voyageai.com/v1/embeddings', key, { model: model.id, input, input_type: kind === 'query' ? 'query' : 'document' })
        : await remote('https://api.openai.com/v1/embeddings', key, { model: model.id, input });
    out.push(...vectorsOf(payload));
  }
  return out;
}

export interface Embedder {
  model: string;
  embed: (texts: string[], kind: EmbedKind) => Promise<number[][]>;
}

export async function embedderFor(settings?: EmbeddingSettings): Promise<Embedder | null> {
  const chosen = settings ?? (await embeddingSettings());
  const model = modelOf(chosen);
  if (!model) return null;
  if (model.provider === 'local') {
    if (!(await localFilesReady())) {
      if (process.env.WIZMONI_EMBED_AUTO_DOWNLOAD !== 'true' || store.state.status === 'failed') return null;
      void downloadLocalModel().catch(() => undefined);
      return null;
    }
    return {
      model: modelKey(model),
      embed: async (texts, kind) => (texts.length ? (await localRuntime()).run(texts.map((text) => e5Input(text, kind))) : []),
    };
  }
  const key = await embeddingKey();
  if (!key) return null;
  return { model: modelKey(model), embed: (texts, kind) => (texts.length ? runRemote(model, key, texts, kind) : Promise.resolve([])) };
}

export async function embed(texts: string[], kind: EmbedKind): Promise<Embedded | null> {
  const embedder = await embedderFor();
  if (!embedder) return null;
  return { model: embedder.model, vectors: await embedder.embed(texts, kind) };
}
