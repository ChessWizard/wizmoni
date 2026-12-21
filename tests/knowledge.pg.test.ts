import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { prisma as Client } from '@/services/db/client';
import type * as StoreModule from '@/services/knowledge/store';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

const fake = vi.hoisted(() => ({ model: 'test:words', calls: [] as string[][], fail: false }));

vi.mock('@/services/knowledge/embedder', () => {
  const GROUPS = [
    ['password', 'şifre', 'credentials', 'login'],
    ['refund', 'iade', 'money', 'back'],
    ['invoice', 'fatura', 'billing'],
    ['deploy', 'release', 'ship'],
  ];
  const vectorOf = (text: string) => {
    const lower = text.toLocaleLowerCase();
    const vector = GROUPS.map((group) => group.reduce((sum, word) => sum + (lower.includes(word) ? 1 : 0), 0));
    const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0)) || 1;
    return vector.map((value) => value / norm);
  };
  const embedder = {
    get model() {
      return fake.model;
    },
    embed: async (texts: string[]) => {
      if (fake.fail) throw new Error('provider down');
      fake.calls.push(texts);
      return texts.map(vectorOf);
    },
  };
  return { embedderFor: async () => embedder, embed: async (texts: string[]) => ({ model: fake.model, vectors: await embedder.embed(texts) }) };
});

describe.skipIf(!url)('knowledge store on PostgreSQL', () => {
  let prisma: typeof Client;
  let store: typeof StoreModule;
  const owner = `test:${Math.random().toString(36).slice(2, 8)}`;
  const other = `${owner}-other`;

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ prisma } = await import('@/services/db/client'));
    store = await import('@/services/knowledge/store');
  });

  beforeEach(() => {
    fake.calls.length = 0;
    fake.model = 'test:words';
    fake.fail = false;
    store.forgetKnowledgeCache();
  });

  afterAll(async () => {
    await prisma.knowledgeChunk.deleteMany({ where: { owner: { in: [owner, other] } } });
  });

  it('indexes documents and embeds only what changed', async () => {
    const doc = { owner, docKey: 'passwords', url: 'https://docs.example.com/passwords', title: 'Passwords', language: 'en', markdown: '# Reset your password\n\nOpen Account settings and choose Reset.' };
    expect(await store.indexDocument(doc)).toEqual({ chunks: 1, embedded: 1 });
    expect(await store.indexDocument(doc)).toEqual({ chunks: 1, embedded: 0 });
    expect(fake.calls).toHaveLength(1);
    await store.indexDocument({ ...doc, markdown: `${doc.markdown}\n\nIt takes a minute.` });
    expect(fake.calls).toHaveLength(2);
    const rows = await prisma.knowledgeChunk.findMany({ where: { owner } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ model: 'test:words', url: doc.url, language: 'en' });
    expect(rows[0].embedding).toHaveLength(4);
  });

  it('finds passages by meaning across languages and by words, blending both', async () => {
    await store.indexDocument({ owner, docKey: 'refunds', url: 'https://docs.example.com/refunds', title: 'İade politikası', language: 'tr', markdown: 'Ödemenizin iade edilmesi 30 gün içinde yapılır.' });
    await store.indexDocument({ owner, docKey: 'invoices', url: 'https://docs.example.com/invoices', title: 'Invoices', language: 'en', markdown: 'Download every invoice from the billing page.' });
    const byMeaning = await store.searchKnowledge({ owners: [owner], query: 'How do I get my money back?' });
    expect(byMeaning[0]).toMatchObject({ docKey: 'refunds', via: 'semantic' });
    const byWords = await store.searchKnowledge({ owners: [owner], query: 'billing invoice' });
    expect(byWords[0]).toMatchObject({ docKey: 'invoices', via: 'both' });
    expect(byWords[0].excerpt).toContain('invoice');
    expect(await store.searchKnowledge({ owners: [other], query: 'invoice' })).toEqual([]);
  });

  it('keeps passages searchable by words when embedding fails, and embeds them later', async () => {
    fake.fail = true;
    await expect(store.indexDocument({ owner, docKey: 'deploys', url: '', title: 'Deploys', markdown: 'Ship a release from the delivery page.' })).rejects.toThrow('provider down');
    const saved = await prisma.knowledgeChunk.findFirst({ where: { owner, docKey: 'deploys' } });
    expect(saved?.model).toBeNull();
    expect((await store.searchKnowledge({ owners: [owner], query: 'release delivery' }))[0]).toMatchObject({ docKey: 'deploys', via: 'lexical' });
    fake.fail = false;
    const result = await store.embedStale(500);
    expect(result.embedded).toBeGreaterThanOrEqual(1);
    expect((await prisma.knowledgeChunk.findFirst({ where: { owner, docKey: 'deploys' } }))?.model).toBe('test:words');
  });

  it('re-embeds everything when the model changes and removes documents that are gone', async () => {
    fake.model = 'test:other';
    await store.embedStale(500);
    expect(await prisma.knowledgeChunk.count({ where: { owner, model: { not: 'test:other' } } })).toBe(0);
    expect(await store.removeDocuments(owner, ['refunds'])).toBeGreaterThan(0);
    expect((await prisma.knowledgeChunk.findMany({ where: { owner } })).map((row) => row.docKey)).toEqual(['refunds']);
    expect(await store.knowledgeStats([owner])).toEqual({ chunks: 1, embedded: 1, model: 'test:other' });
  });
});
