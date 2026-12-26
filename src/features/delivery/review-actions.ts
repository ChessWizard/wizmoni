'use server';

import type { z } from 'zod';
import { claudePickSchema } from '@/core/claude/processes';
import type { ThreadComment } from '@/core/delivery/review';
import { reviewSubmitSchema, singleCommentSchema, threadReplySchema, threadResolveSchema } from '@/core/delivery/review';
import { audit } from '@/services/audit/log';
import { requireFeature } from '@/services/auth/guard';
import type { PullThread } from '@/services/delivery/pulls';
import { commentOnLine, replyOnThread, resolveThread, submitPullReview } from '@/services/delivery/pulls';
import { DeliveryError } from '@/services/delivery/repos';
import { reviewPullCode } from '@/services/delivery/review';
import { getLocale } from '@/services/panel/locale';
import { type Deferred, settleOrDefer } from '@/services/claude/deferred';

type Failed = { error: string; detail?: string };

function firstIssue(error: z.ZodError): string {
  const message = error.issues[0]?.message ?? '';
  return /^[a-z]+(\.[a-zA-Z0-9]+)+$/.test(message) ? message : 'form.error.invalid';
}

function field(input: unknown, key: string): string {
  const value = input && typeof input === 'object' ? (input as Record<string, unknown>)[key] : undefined;
  return typeof value === 'string' ? value : '';
}

async function guarded<T extends object>(work: () => Promise<T>): Promise<T | Failed> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof DeliveryError) return error.detail ? { error: error.key, detail: error.detail } : { error: error.key };
    throw error;
  }
}

export async function commentLineAction(projectId: string, input: unknown): Promise<{ ok: true; thread: PullThread } | Failed> {
  const user = await requireFeature('delivery.pulls.review', projectId, { repository: field(input, 'repositoryId') });
  const parsed = singleCommentSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  return guarded(async () => {
    const done = await commentOnLine(projectId, parsed.data, user.name || user.email);
    const comment = parsed.data.comment;
    await audit(
      'delivery.pull.lineCommented',
      { repositoryId: parsed.data.repositoryId, repository: done.repository, number: parsed.data.number, path: comment.path, line: done.thread.line, side: done.thread.side, startLine: done.thread.startLine, length: comment.body.length },
      { projectId, userId: user.id },
    );
    return { ok: true as const, thread: done.thread };
  });
}

export async function replyThreadAction(projectId: string, input: unknown): Promise<{ ok: true; comment: ThreadComment } | Failed> {
  const user = await requireFeature('delivery.pulls.review', projectId, { repository: field(input, 'repositoryId') });
  const parsed = threadReplySchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  return guarded(async () => {
    const done = await replyOnThread(projectId, parsed.data, user.name || user.email);
    await audit('delivery.pull.replied', { repositoryId: parsed.data.repositoryId, repository: done.repository, number: parsed.data.number, inReplyTo: parsed.data.commentId, length: parsed.data.body.length }, { projectId, userId: user.id });
    return { ok: true as const, comment: done.comment };
  });
}

export async function resolveThreadAction(projectId: string, input: unknown): Promise<{ ok: true; resolved: boolean } | Failed> {
  const user = await requireFeature('delivery.pulls.review', projectId, { repository: field(input, 'repositoryId') });
  const parsed = threadResolveSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  return guarded(async () => {
    const done = await resolveThread(projectId, parsed.data);
    await audit(done.resolved ? 'delivery.pull.threadResolved' : 'delivery.pull.threadReopened', { repositoryId: parsed.data.repositoryId, repository: done.repository, number: parsed.data.number, threadId: parsed.data.threadId }, { projectId, userId: user.id });
    return { ok: true as const, resolved: done.resolved };
  });
}

export async function submitReviewAction(projectId: string, input: unknown): Promise<{ ok: true; comments: number; dropped: number; url: string | null } | Failed> {
  const user = await requireFeature('delivery.pulls.review', projectId, { repository: field(input, 'repositoryId') });
  const parsed = reviewSubmitSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  return guarded(async () => {
    const done = await submitPullReview(projectId, parsed.data, user.name || user.email);
    await audit(
      'delivery.pull.reviewed',
      { repositoryId: parsed.data.repositoryId, repository: done.repository, number: parsed.data.number, event: parsed.data.event, comments: done.comments, dropped: done.dropped, drafted: parsed.data.drafted, sha: parsed.data.sha },
      { projectId, userId: user.id },
    );
    return { ok: true as const, comments: done.comments, dropped: done.dropped, url: done.url };
  });
}

export async function reviewCodeAction(projectId: string, repositoryId: string, number: number, pick?: unknown): Promise<Deferred<{ ok: true; analysisId: string } | Failed>> {
  const user = await requireFeature('delivery.pulls.claude', projectId, { repository: repositoryId });
  if (!Number.isInteger(number) || number <= 0 || number >= 10_000_000) return { error: 'delivery.pull.error.number' };
  const chosen = claudePickSchema.safeParse(pick ?? {});
  const language = (chosen.success ? chosen.data.language : null) ?? (await getLocale());
  return settleOrDefer(user.id, async () => {
    const result = await reviewPullCode({ projectId, userId: user.id, repositoryId, number, language, pick: chosen.success ? chosen.data : null });
    if ('error' in result) return { error: result.error };
    await audit('delivery.pull.codeReviewed', { repositoryId, number, analysisId: result.analysisId, model: result.model, problems: result.review.problems.length, checks: result.review.checks.length }, { projectId, userId: user.id });
    return { ok: true as const, analysisId: result.analysisId };
  });
}
