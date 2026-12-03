import type { Engine } from '@/core/claude/prompts';
import { ENGINES } from '@/core/claude/prompts';

/**
 * A conversation that exists only on screen until its first question: what it is about and
 * which engine answers it. Opening one writes nothing; sending the first question creates
 * it with that question, so an opened and abandoned conversation leaves no empty record.
 */
export interface DraftChat {
  engine: Engine;
  resourceId: string | null;
  findingId: string | null;
  title: string;
}

export type AssistantQuery = Record<string, string | string[] | undefined>;

function one(value: string | string[] | undefined): string | null {
  const text = Array.isArray(value) ? value[0] : value;
  return text && text.trim() ? text.trim() : null;
}

/** The address that opens a draft: `ask` for a finding or resource, `new` for the project. */
export function draftHref(slug: string, draft: { resourceId?: string | null; findingId?: string | null; title?: string; engine?: Engine; ask?: boolean }): string {
  const query = new URLSearchParams({ [draft.ask ? 'ask' : 'new']: '1' });
  if (draft.engine) query.set('engine', draft.engine);
  if (draft.resourceId) query.set('resource', draft.resourceId);
  if (draft.findingId) query.set('finding', draft.findingId);
  if (draft.title) query.set('title', draft.title.slice(0, 120));
  return `/p/${slug}/assistant?${query.toString()}`;
}

/** The draft an address asks for, or null when it opens a stored conversation or none. */
export function draftFromQuery(query: AssistantQuery, defaultEngine: Engine): (DraftChat & { ask: boolean }) | null {
  const ask = one(query.ask) === '1';
  if (!ask && one(query.new) !== '1') return null;
  const engine = one(query.engine);
  return {
    ask,
    engine: engine && (ENGINES as readonly string[]).includes(engine) ? (engine as Engine) : defaultEngine,
    resourceId: one(query.resource),
    findingId: one(query.finding),
    title: (one(query.title) ?? '…').slice(0, 120),
  };
}
