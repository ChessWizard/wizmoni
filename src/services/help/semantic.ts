import { describeError } from '@/core/format/errors';
import type { KnowledgeHit } from '@/services/knowledge/store';
import { indexDocument, removeDocuments, searchKnowledge } from '@/services/knowledge/store';
import { prisma } from '@/services/db/client';
import { embeddingSettings } from '@/services/settings/settings';
import { helpUrl, navOrder, publicHelp, publicHelpPage } from './public';

export const helpOwner = (centerId: string) => `help:${centerId}`;

const state = globalThis as unknown as { __wizmoniHelpIndexed?: Map<string, string> };
const signatures = () => (state.__wizmoniHelpIndexed ??= new Map());

export async function indexHelpCenter(slug: string, force = false): Promise<{ pages: number; chunks: number; embedded: number } | null> {
  const base = await publicHelp(slug);
  if (!base) return null;
  const signature = `${base.updatedAt ?? 0}:${base.languages.join(',')}`;
  if (!force && signatures().get(base.id) === signature) return { pages: 0, chunks: 0, embedded: 0 };
  const owner = helpOwner(base.id);
  const keep: string[] = [];
  let pages = 0;
  let chunks = 0;
  let embedded = 0;
  let failure: unknown = null;
  for (const language of base.languages) {
    const help = language === base.language ? base : await publicHelp(slug, language);
    if (!help) continue;
    for (const page of navOrder(help)) {
      const found = await publicHelpPage(slug, page.slug, language);
      if (!found) continue;
      const docKey = `${language}:${page.slug}`;
      keep.push(docKey);
      pages += 1;
      try {
        const done = await indexDocument({ owner, docKey, url: helpUrl(help.route, { kind: 'page', page: page.slug }, language) ?? '', title: page.title, language, markdown: [page.title, page.summary ?? '', found.body].filter(Boolean).join('\n\n') });
        chunks += done.chunks;
        embedded += done.embedded;
      } catch (error) {
        failure = error;
      }
    }
  }
  await removeDocuments(owner, keep);
  if (failure) throw new Error(describeError(failure));
  signatures().set(base.id, signature);
  return { pages, chunks, embedded };
}

let running = false;

export async function helpIndexTick(): Promise<void> {
  if (running) return;
  running = true;
  try {
    const centers = await prisma.helpCenter.findMany({ where: { enabled: true }, select: { slug: true } });
    for (const center of centers) await indexHelpCenter(center.slug).catch(() => undefined);
    const live = new Set((await prisma.helpCenter.findMany({ select: { id: true } })).map((row) => helpOwner(row.id)));
    const stale = await prisma.knowledgeChunk.findMany({ where: { owner: { startsWith: 'help:' } }, distinct: ['owner'], select: { owner: true } });
    for (const row of stale) if (!live.has(row.owner)) await removeDocuments(row.owner);
  } finally {
    running = false;
  }
}

export async function semanticHelpHits(centerId: string, query: string, language: string | null, limit: number): Promise<KnowledgeHit[]> {
  const settings = await embeddingSettings();
  if (settings.provider === 'off') return [];
  const hits = await searchKnowledge({ owners: [helpOwner(centerId)], query, limit: Math.min(20, limit * 2), language }).catch(() => []);
  return hits.filter((hit) => hit.via !== 'lexical');
}
