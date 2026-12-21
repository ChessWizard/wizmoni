import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { prisma as Client } from '@/services/db/client';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

vi.mock('@/services/knowledge/embedder', () => {
  const GROUPS = [
    ['password', 'credentials', 'login', 'sign in'],
    ['refund', 'money back', 'return'],
    ['invoice', 'billing', 'receipt'],
  ];
  const vectorOf = (text: string) => {
    const lower = text.toLocaleLowerCase();
    const vector = GROUPS.map((group) => group.reduce((sum, word) => sum + (lower.includes(word) ? 1 : 0), 0));
    const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0)) || 1;
    return vector.map((value) => value / norm);
  };
  const embedder = { model: 'test:help-words', embed: async (texts: string[]) => texts.map(vectorOf) };
  return { embedderFor: async () => embedder, embed: async (texts: string[]) => ({ model: embedder.model, vectors: texts.map(vectorOf) }) };
});

describe.skipIf(!url)('semantic help search on PostgreSQL', () => {
  let prisma: typeof Client;
  const suffix = Math.random().toString(36).slice(2, 8);
  let projectId = '';

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ prisma } = await import('@/services/db/client'));
  });

  afterAll(async () => {
    if (!prisma) return;
    if (projectId) await prisma.project.deleteMany({ where: { id: projectId } });
    await prisma.knowledgeChunk.deleteMany({ where: { owner: { startsWith: 'help:' }, url: { contains: suffix } } });
    await prisma.$disconnect();
  });

  it('finds a page by meaning when no word matches, and drops it when the center goes', async () => {
    const { indexHelpCenter, helpOwner } = await import('@/services/help/semantic');
    const { forgetHelp, searchHelp } = await import('@/services/help/public');
    const project = await prisma.project.create({ data: { slug: `hs-${suffix}`, name: `HS ${suffix}` } });
    projectId = project.id;
    const slug = `hs-${suffix}`;
    const center = await prisma.helpCenter.create({ data: { projectId: project.id, slug, title: 'Support', language: 'en', languages: ['en'], enabled: true } });
    const page = (title: string, pageSlug: string, body: string) => ({ centerId: center.id, slug: pageSlug, title, body, published: { title, summary: null, kind: 'guide', body, tags: [] }, publishedAt: new Date() });
    await prisma.helpPage.createMany({
      data: [
        page('Reset your password', 'reset-password', 'Open the sign in page and choose forgot password to set new credentials.'),
        page('Ask for a refund', 'refunds', 'We return the money back within five days of the request.'),
        page('Download an invoice', 'invoices', 'Every billing period has a receipt under Account.'),
      ],
    });
    const indexed = await indexHelpCenter(slug, true);
    expect(indexed).toMatchObject({ pages: 3 });
    expect(await prisma.knowledgeChunk.count({ where: { owner: helpOwner(center.id) } })).toBeGreaterThanOrEqual(3);

    const byWord = await searchHelp(slug, 'invoice');
    expect(byWord?.hits[0]?.page.slug).toBe('invoices');

    const byMeaning = await searchHelp(slug, 'I cannot login anymore');
    expect(byMeaning?.hits.map((hit) => hit.page.slug)).toContain('reset-password');
    expect(byMeaning?.hits[0]?.page.slug).toBe('reset-password');

    await prisma.helpPage.deleteMany({ where: { centerId: center.id, slug: 'refunds' } });
    await prisma.helpCenter.update({ where: { id: center.id }, data: { title: 'Support center' } });
    forgetHelp(slug);
    await indexHelpCenter(slug, true);
    expect(await prisma.knowledgeChunk.count({ where: { owner: helpOwner(center.id), docKey: 'en:refunds' } })).toBe(0);
  });
});
