import { Prisma } from '@prisma/client';
import { chatSubjectOf } from '@/core/claude/subject';
import { prisma } from '@/services/db/client';
import type { Page } from '@/services/db/cursor';
import { decodeCursor, encodeCursor, pageSize } from '@/services/db/cursor';

export interface ConversationSummary {
  id: string;
  title: string;
  engine: string;
  updatedAt: number;
  messages: number;
  scope: string | null;
  match: { role: 'user' | 'assistant'; text: string } | null;
}

export const CONVERSATION_PAGE = 25;
export const SEARCH_LIMIT = 120;
export const SEARCH_WORDS = 5;
const SNIPPET_LEAD = 60;
const SNIPPET_LENGTH = 180;

export function searchTerms(query: string | null | undefined): string[] {
  const words = (query ?? '').normalize('NFC').slice(0, SEARCH_LIMIT).split(/\s+/).filter(Boolean);
  const seen = new Map<string, string>();
  for (const word of words) if (!seen.has(word.toLowerCase())) seen.set(word.toLowerCase(), word.slice(0, 64));
  return [...seen.values()].slice(0, SEARCH_WORDS);
}

export function snippetOf(text: string, start: number, size: number): string {
  const body = text.replace(/\s+/g, ' ').trim();
  return `${start > 1 ? '…' : ''}${body}${start - 1 + text.length < size ? '…' : ''}`;
}

type ScopeRow = { resourceId: string | null; findingId: string | null; subject: Prisma.JsonValue | null };

export function conversationScope(row: ScopeRow, names: ReadonlyMap<string, string>): string | null {
  if (row.resourceId) return names.get(row.resourceId) ?? null;
  if (row.findingId) return 'finding';
  return chatSubjectOf(row.subject)?.label ?? null;
}

function matches(term: string): Prisma.Sql {
  return Prisma.sql`(strpos(lower(s."title"), lower(${term})) > 0 OR EXISTS (SELECT 1 FROM "ChatMessage" m WHERE m."sessionId" = s."id" AND m."role" IN ('user', 'assistant') AND strpos(lower(m."content"), lower(${term})) > 0))`;
}

async function snippets(ids: string[], terms: string[]): Promise<Map<string, ConversationSummary['match']>> {
  const out = new Map<string, ConversationSummary['match']>();
  const term = [...terms].sort((a, b) => b.length - a.length)[0];
  if (!term || !ids.length) return out;
  const rows = await prisma.$queryRaw<{ sessionId: string; role: string; text: string; start: number; size: number }[]>(Prisma.sql`
    SELECT DISTINCT ON (m."sessionId") m."sessionId" AS "sessionId", m."role" AS "role",
           substr(m."content", greatest(1, strpos(lower(m."content"), lower(${term})) - ${SNIPPET_LEAD}::int), ${SNIPPET_LENGTH}::int) AS "text",
           greatest(1, strpos(lower(m."content"), lower(${term})) - ${SNIPPET_LEAD}::int) AS "start",
           length(m."content") AS "size"
    FROM "ChatMessage" m
    WHERE m."sessionId" IN (${Prisma.join(ids)}) AND m."role" IN ('user', 'assistant') AND strpos(lower(m."content"), lower(${term})) > 0
    ORDER BY m."sessionId", m."createdAt" DESC
  `);
  for (const row of rows) out.set(row.sessionId, { role: row.role === 'user' ? 'user' : 'assistant', text: snippetOf(row.text, Number(row.start), Number(row.size)) });
  return out;
}

export async function conversationsPage(projectId: string, options: { cursor?: string | null; query?: string | null; size?: number } = {}): Promise<Page<ConversationSummary>> {
  const take = pageSize(options.size ?? CONVERSATION_PAGE, 50);
  const after = decodeCursor(options.cursor, ['number', 'string']);
  const terms = searchTerms(options.query);
  const conditions: Prisma.Sql[] = [Prisma.sql`s."projectId" = ${projectId}`, Prisma.sql`EXISTS (SELECT 1 FROM "ChatMessage" x WHERE x."sessionId" = s."id")`, ...terms.map(matches)];
  if (after) conditions.push(Prisma.sql`(s."updatedAt", s."id") < (${new Date(after[0] as number).toISOString()}::timestamp(3), ${after[1] as string})`);
  const found = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT s."id" FROM "ChatSession" s
    WHERE ${Prisma.join(conditions, ' AND ')}
    ORDER BY s."updatedAt" DESC, s."id" DESC
    LIMIT ${take + 1}
  `);
  const ids = found.slice(0, take).map((row) => row.id);
  if (!ids.length) return { items: [], next: null };
  const [rows, matched] = await Promise.all([
    prisma.chatSession.findMany({ where: { id: { in: ids }, projectId }, include: { _count: { select: { messages: true } } } }),
    snippets(ids, terms),
  ]);
  const resourceIds = [...new Set(rows.map((row) => row.resourceId).filter((id): id is string => Boolean(id)))];
  const names = new Map((resourceIds.length ? await prisma.resource.findMany({ where: { id: { in: resourceIds }, projectId }, select: { id: true, name: true } }) : []).map((resource) => [resource.id, resource.name]));
  const byId = new Map(rows.map((row) => [row.id, row]));
  const items = ids
    .map((id) => byId.get(id))
    .filter((row): row is NonNullable<typeof row> => Boolean(row))
    .map((row) => ({
      id: row.id,
      title: row.title,
      engine: row.engine,
      updatedAt: row.updatedAt.getTime(),
      messages: row._count.messages,
      scope: conversationScope(row, names),
      match: matched.get(row.id) ?? null,
    }));
  const last = items[items.length - 1];
  return { items, next: found.length > take && last ? encodeCursor([last.updatedAt, last.id]) : null };
}
