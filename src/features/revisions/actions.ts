'use server';

import { revalidatePath } from 'next/cache';
import type { SplitEntry } from '@/core/revisions/split';
import { checkSplit } from '@/core/revisions/split';
import { describeError } from '@/core/format/errors';
import { audit } from '@/services/audit/log';
import { requireFeature } from '@/services/auth/guard';
import { reachable } from '@/services/hosts/access';
import type { RolloutAction } from '@/services/revisions/read';
import { applyRollout, applySplit } from '@/services/revisions/read';
import { notifyChange } from '@/services/notifications/changes';
import { getResource } from '@/services/resources/repo';
import type { DeployPlan, SplitTarget, TemplateChange } from '@/core/revisions/template';
import { checkPlan, TRAFFIC_TAG } from '@/core/revisions/template';
import { compareRevision, deployRevision, planKind, removeRevision, runHandle, tagRevision } from '@/services/revisions/deploy';
import type { Reachable } from '@/services/hosts/access';

/**
 * Move a service's traffic (or a worker pool's instances) between revisions. A dry run checks
 * the split and changes nothing; a real change is written to the audit log with the split it
 * replaced.
 */
export async function setTrafficAction(resourceId: string, split: SplitEntry[], dryRun: boolean): Promise<{ ok: true; dryRun: boolean } | { error: string }> {
  const user = await requireFeature('resources.revisions.change', { resource: resourceId });
  const resource = await getResource(resourceId);
  if (!resource) return { error: 'revisions.error.missing' };
  const invalid = checkSplit(split);
  if (invalid) return { error: invalid };
  try {
    const result = await applySplit(await reachable(resource), split, dryRun);
    if (!dryRun) {
      await audit('revision.traffic', { name: resource.name, split, previous: result.previous, operation: result.operation }, { projectId: resource.projectId, userId: user.id });
      await notifyChange({
        resource,
        kind: 'change.traffic',
        titleKey: 'notif.change.traffic.title',
        bodyKey: 'notif.change.traffic.body',
        params: { split: split.map((entry) => `${entry.revision || 'latest'}${entry.tag ? ` (${entry.tag})` : ''} ${entry.percent}%`).join(' · ') },
        page: 'revisions',
        by: user,
      });
      revalidatePath('/p', 'layout');
    }
    return { ok: true, dryRun };
  } catch (error) {
    return { error: describeError(error) };
  }
}

/** Restart, pause, resume or roll back what runs; a dry run checks it first and changes nothing. */
export async function rolloutAction(resourceId: string, action: RolloutAction, revision: string | null, dryRun: boolean): Promise<{ ok: true; dryRun: boolean } | { error: string }> {
  const user = await requireFeature('resources.revisions.change', { resource: resourceId });
  const resource = await getResource(resourceId);
  if (!resource) return { error: 'revisions.error.missing' };
  try {
    const result = await applyRollout(await reachable(resource), action, revision, dryRun);
    if (!dryRun) {
      await audit('revision.rollout', { name: resource.name, action, revision, ...result }, { projectId: resource.projectId, userId: user.id });
      await notifyChange({
        resource,
        kind: 'change.rollout',
        titleKey: 'notif.change.rollout.title',
        bodyKey: 'notif.change.rollout.body',
        params: { action, revision: revision ?? '—' },
        page: 'revisions',
        by: user,
      });
      revalidatePath('/p', 'layout');
    }
    return { ok: true, dryRun };
  } catch (error) {
    return { error: describeError(error) };
  }
}

type Loaded = { resource: NonNullable<Awaited<ReturnType<typeof getResource>>>; target: Reachable };

async function loadTarget(resourceId: string, fits: (target: Reachable) => unknown): Promise<Loaded | { error: string }> {
  const resource = await getResource(resourceId);
  if (!resource) return { error: 'revisions.error.missing' };
  const target = await reachable(resource);
  return fits(target) ? { resource, target } : { error: 'revisions.deploy.error.notRun' };
}

async function recordRevisionChange(loaded: Loaded, user: { id: string; name: string; email: string }, action: string, detail: Record<string, unknown>, summary: string): Promise<void> {
  await audit(`revision.${action}`, { name: loaded.resource.name, ...detail }, { projectId: loaded.resource.projectId, userId: user.id });
  await notifyChange({
    resource: loaded.resource,
    kind: 'change.revision',
    titleKey: 'notif.change.revision.title',
    bodyKey: 'notif.change.revision.body',
    params: { action, summary },
    page: 'revisions',
    by: user,
  });
  revalidatePath('/p', 'layout');
}

export type DeployResult = { ok: true; dryRun: boolean; changes: TemplateChange[]; newRevision: string | null; split: SplitTarget[]; operation: string | null } | { error: string };

/**
 * Deploy a new revision from the current template or from an earlier revision, with the
 * changes in the plan. A dry run checks the whole update, changes nothing and answers with what
 * would change; a real deploy is written to the audit log.
 */
export async function deployRevisionAction(resourceId: string, plan: DeployPlan, dryRun: boolean): Promise<DeployResult> {
  const user = await requireFeature('resources.revisions.change', { resource: resourceId });
  const loaded = await loadTarget(resourceId, planKind);
  if ('error' in loaded) return loaded;
  const invalid = checkPlan(plan, planKind(loaded.target) ?? 'workerPool');
  if (invalid) return { error: invalid };
  try {
    const result = await deployRevision(loaded.target, plan, dryRun);
    if (!dryRun) {
      const changed = result.changes.map((change) => change.field);
      await recordRevisionChange(
        loaded,
        user,
        'deploy',
        { source: plan.source, traffic: plan.traffic, tag: plan.tag ?? null, newRevision: result.newRevision, changed, previousImage: result.previousImage, operation: result.operation },
        `${plan.source === 'current' ? 'current template' : plan.source} → ${result.newRevision ?? 'new revision'} · ${plan.traffic === 'latest' ? 'all traffic' : 'no traffic'} · ${changed.length} change(s)`,
      );
    }
    return { ok: true, dryRun, ...result };
  } catch (error) {
    return { error: describeError(error) };
  }
}

export async function compareRevisionAction(resourceId: string, revision: string): Promise<{ ok: true; changes: TemplateChange[] } | { error: string }> {
  await requireFeature('resources.revisions', { resource: resourceId });
  const loaded = await loadTarget(resourceId, planKind);
  if ('error' in loaded) return loaded;
  try {
    return { ok: true, changes: await compareRevision(loaded.target, revision) };
  } catch (error) {
    return { error: describeError(error) };
  }
}

export async function deleteRevisionAction(resourceId: string, revision: string, dryRun: boolean): Promise<{ ok: true; dryRun: boolean } | { error: string }> {
  const user = await requireFeature('resources.revisions.change', { resource: resourceId });
  const loaded = await loadTarget(resourceId, runHandle);
  if ('error' in loaded) return loaded;
  try {
    const result = await removeRevision(loaded.target, revision, dryRun);
    if (!dryRun) await recordRevisionChange(loaded, user, 'delete', { revision, operation: result.operation }, revision);
    return { ok: true, dryRun };
  } catch (error) {
    return { error: describeError(error) };
  }
}

export async function tagRevisionAction(resourceId: string, revision: string, tag: string | null, dryRun: boolean): Promise<{ ok: true; dryRun: boolean } | { error: string }> {
  const user = await requireFeature('resources.revisions.change', { resource: resourceId });
  if (tag !== null && !TRAFFIC_TAG.test(tag)) return { error: 'revisions.deploy.error.tag' };
  const loaded = await loadTarget(resourceId, runHandle);
  if ('error' in loaded) return loaded;
  try {
    const result = await tagRevision(loaded.target, revision, tag, dryRun);
    if (!dryRun) await recordRevisionChange(loaded, user, 'tag', { revision, tag, previous: result.previous, operation: result.operation }, `${revision} ${tag ? `→ ${tag}` : '(tag removed)'}`);
    return { ok: true, dryRun };
  } catch (error) {
    return { error: describeError(error) };
  }
}
