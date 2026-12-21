import type { SourceUse, SourceUseKind } from '@/core/bots/sources';
import { SOURCE_EXCERPT_MAX, SOURCE_USE_KINDS, shortExcerpt } from '@/core/bots/sources';
import { describeError } from '@/core/format/errors';
import { prisma } from '@/services/db/client';

const PER_ANSWER = 40;

export interface SourceUseView {
  id: string;
  conversationId: string | null;
  messageId: string | null;
  kind: SourceUseKind;
  sourceId: string | null;
  source: string | null;
  project: string | null;
  title: string;
  url: string;
  tool: string;
  excerpt: string;
  score: number | null;
  createdAt: number;
}

export function sourcesOf(meta: unknown): SourceUse[] {
  if (!meta || typeof meta !== 'object') return [];
  const list = (meta as { sources?: unknown }).sources;
  if (!Array.isArray(list)) return [];
  return list.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const raw = item as Partial<SourceUse>;
    if (!raw.kind || !(SOURCE_USE_KINDS as readonly string[]).includes(raw.kind)) return [];
    return [
      {
        kind: raw.kind,
        sourceId: typeof raw.sourceId === 'string' ? raw.sourceId : null,
        project: typeof raw.project === 'string' ? raw.project : null,
        title: typeof raw.title === 'string' ? raw.title : '',
        url: typeof raw.url === 'string' ? raw.url : '',
        tool: typeof raw.tool === 'string' ? raw.tool : '',
        excerpt: typeof raw.excerpt === 'string' ? raw.excerpt : '',
        score: typeof raw.score === 'number' && Number.isFinite(raw.score) ? raw.score : null,
      },
    ];
  });
}

export async function recordSourceUses(input: { botId: string | null | undefined; conversationId?: string | null; messageId?: string | null; sources: readonly SourceUse[] | null | undefined; at?: Date }): Promise<number> {
  if (!input.botId || !input.sources?.length) return 0;
  const at = input.at ?? new Date();
  try {
    const { count } = await prisma.botSourceUse.createMany({
      data: input.sources.slice(0, PER_ANSWER).map((use) => ({
        botId: input.botId as string,
        conversationId: input.conversationId ?? null,
        messageId: input.messageId ?? null,
        kind: use.kind,
        sourceId: use.sourceId,
        project: use.project,
        title: use.title.slice(0, 300),
        url: use.url.slice(0, 2000),
        tool: use.tool.slice(0, 100),
        excerpt: shortExcerpt(use.excerpt, SOURCE_EXCERPT_MAX),
        score: use.score,
        createdAt: at,
      })),
    });
    return count;
  } catch (error) {
    console.error(`[wizmoni] source log: ${describeError(error)}`);
    return 0;
  }
}

export async function listSourceUses(botId: string, filter: { kind?: SourceUseKind | null; sourceId?: string | null; cursor?: string | null; take?: number }): Promise<{ items: SourceUseView[]; next: string | null }> {
  const take = Math.min(100, Math.max(1, filter.take ?? 30));
  const rows = await prisma.botSourceUse.findMany({
    where: { botId, ...(filter.kind ? { kind: filter.kind } : {}), ...(filter.sourceId ? { sourceId: filter.sourceId } : {}) },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: take + 1,
    ...(filter.cursor ? { cursor: { id: filter.cursor }, skip: 1 } : {}),
  });
  const page = rows.slice(0, take);
  const ids = [...new Set(page.map((row) => row.sourceId).filter((value): value is string => Boolean(value)))];
  const names = new Map((ids.length ? await prisma.botSource.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : []).map((row) => [row.id, row.name]));
  const items = page.map((row) => ({
    id: row.id,
    conversationId: row.conversationId,
    messageId: row.messageId,
    kind: ((SOURCE_USE_KINDS as readonly string[]).includes(row.kind) ? row.kind : 'source') as SourceUseKind,
    sourceId: row.sourceId,
    source: row.sourceId ? (names.get(row.sourceId) ?? null) : null,
    project: row.project,
    title: row.title,
    url: row.url,
    tool: row.tool,
    excerpt: row.excerpt,
    score: row.score,
    createdAt: row.createdAt.getTime(),
  }));
  return { items, next: rows.length > take ? (items.at(-1)?.id ?? null) : null };
}
