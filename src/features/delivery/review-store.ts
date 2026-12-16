import { useCallback, useSyncExternalStore } from 'react';
import { z } from 'zod';
import { REVIEW_EVENTS } from '@/core/delivery/pulls';
import type { ReviewEvent } from '@/core/delivery/pulls';
import { REVIEW_SIDES } from '@/core/delivery/review';
import type { ReviewSide } from '@/core/delivery/review';

export interface PendingComment {
  id: string;
  path: string;
  line: number;
  side: ReviewSide;
  startLine: number | null;
  startSide: ReviewSide | null;
  body: string;
  source: string | null;
}

export interface PendingReview {
  event: ReviewEvent;
  body: string;
  comments: PendingComment[];
  drafted: boolean;
  sha: string | null;
}

export const EMPTY_REVIEW: PendingReview = { event: 'COMMENT', body: '', comments: [], drafted: false, sha: null };

const commentSchema = z.object({
  id: z.string(),
  path: z.string(),
  line: z.number().int().positive(),
  side: z.enum(REVIEW_SIDES).catch('RIGHT'),
  startLine: z.number().int().positive().nullable().catch(null),
  startSide: z.enum(REVIEW_SIDES).nullable().catch(null),
  body: z.string(),
  source: z.string().nullable().catch(null),
});

const pendingSchema = z.object({
  event: z.enum(REVIEW_EVENTS).catch('COMMENT'),
  body: z.string().catch(''),
  comments: z
    .array(z.unknown())
    .catch([])
    .transform((items) =>
      items.flatMap((item) => {
        const parsed = commentSchema.safeParse(item);
        return parsed.success ? [parsed.data] : [];
      }),
    ),
  drafted: z.boolean().catch(false),
  sha: z.string().nullable().catch(null),
});

const viewedSchema = z.record(z.string(), z.string());

type Entry<T> = { raw: string | null; value: T };

const listeners = new Set<() => void>();
const memory = new Map<string, Entry<unknown>>();

function onStorage(event: StorageEvent): void {
  if (!event.key || !memory.has(event.key)) return;
  memory.delete(event.key);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) window.removeEventListener('storage', onStorage);
  };
}

function read<T>(key: string, parse: (raw: string | null) => T): T {
  const known = memory.get(key);
  if (known) return known.value as T;
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(key);
  } catch {
    raw = null;
  }
  const value = parse(raw);
  memory.set(key, { raw, value });
  return value;
}

function persist(key: string, raw: string | null): void {
  try {
    if (raw === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, raw);
  } catch {
    return;
  }
}

function write<T>(key: string, value: T, empty: boolean): void {
  const raw = empty ? null : JSON.stringify(value);
  memory.set(key, { raw, value });
  persist(key, raw);
  for (const listener of listeners) listener();
}

function parsePending(raw: string | null): PendingReview {
  if (!raw) return EMPTY_REVIEW;
  try {
    const parsed = pendingSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : EMPTY_REVIEW;
  } catch {
    return EMPTY_REVIEW;
  }
}

function parseViewed(raw: string | null): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed = viewedSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

const NO_VIEWED: Record<string, string> = {};

export function reviewKey(repositoryId: string, number: number): string {
  return `wizmoni.pr.review.${repositoryId}.${number}`;
}

export function isEmptyReview(review: PendingReview): boolean {
  return !review.comments.length && !review.body.trim() && review.event === 'COMMENT';
}

export function usePendingReview(repositoryId: string, number: number): [PendingReview, (update: (current: PendingReview) => PendingReview) => void] {
  const key = reviewKey(repositoryId, number);
  const review = useSyncExternalStore(
    subscribe,
    () => read(key, parsePending),
    () => EMPTY_REVIEW,
  );
  const update = useCallback(
    (change: (current: PendingReview) => PendingReview) => {
      const next = change(read(key, parsePending));
      write(key, next, isEmptyReview(next));
    },
    [key],
  );
  return [review, update];
}

export function useViewedFiles(repositoryId: string, number: number): [Record<string, string>, (path: string, hash: string | null) => void] {
  const key = `wizmoni.pr.viewed.${repositoryId}.${number}`;
  const viewed = useSyncExternalStore(
    subscribe,
    () => read(key, parseViewed),
    () => NO_VIEWED,
  );
  const mark = useCallback(
    (path: string, hash: string | null) => {
      const current = read(key, parseViewed);
      const next = { ...current };
      if (hash) next[path] = hash;
      else delete next[path];
      write(key, next, Object.keys(next).length === 0);
    },
    [key],
  );
  return [viewed, mark];
}

export function newCommentId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}
