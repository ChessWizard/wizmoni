'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import type { Access } from '@/core/auth/claims';
import { allows, permits } from '@/core/auth/claims';
import type { GithubEnvironmentRules } from '@/core/environments/places';
import type { CopyInput, TargetKind } from '@/core/environments/model';
import { adoptPicksSchema, copyInputSchema, entryInputSchema, envTokenInputSchema, environmentInputSchema, importInputSchema, storeInputSchema, targetInputSchema } from '@/core/environments/model';
import { restartsRuntime } from '@/core/environments/plan';
import type { PullAnswer } from '@/core/environments/pull';
import { PULL_PATH } from '@/core/environments/pull';
import type { Feature } from '@/core/auth/features';
import { audit } from '@/services/audit/log';
import { requireAccess, requireFeature } from '@/services/auth/guard';
import { scanHostKeys } from '@/services/backups/sftp';
import { prisma } from '@/services/db/client';
import { clientOf } from '@/services/delivery/providers/github';
import type { FoundValue, TargetPreview } from '@/services/environments/deliver';
import { foundValues, targetRow, validateDelivery } from '@/services/environments/deliver';
import { EnvError, envFailure } from '@/services/environments/errors';
import { createEnvironment, deleteEnvironment, deleteStore, environmentOf, saveStore, saveTarget, updateEnvironment } from '@/services/environments/manage';
import { revealValue } from '@/services/environments/reveal';
import type { AppliedChange, ChangeSummary, EnvChange } from '@/services/environments/requests';
import { applyChange, cancelRequest, decideRequest, describeChange, openRequest } from '@/services/environments/requests';
import { storeClient } from '@/services/environments/stores';
import { readGithubRules, saveGithubRules } from '@/services/environments/targets/github';
import { createEnvToken, revokeEnvToken } from '@/services/environments/tokens';
import type { EnvironmentWithStore } from '@/services/environments/values';
import { retireVersion } from '@/services/environments/values';
import type { VersionView } from '@/services/environments/view';
import { entryVersions } from '@/services/environments/view';
import { publicUrl } from '@/services/paths';
import type { FormResult } from '@/features/settings/actions';
import type { Failure } from '@/shared/lib/reach';
import { askPull } from './pull-check';

function failed(error: unknown, fallback: string): Failure {
  const failure = envFailure(error, fallback);
  return { error: failure.key, ...(failure.detail ? { detail: failure.detail } : {}) };
}

function issue(error: z.ZodError): Failure {
  const message = error.issues[0]?.message ?? '';
  return { error: message.startsWith('env.') ? message : 'form.error.invalid' };
}

function refresh(): void {
  revalidatePath('/p', 'layout');
}

const FORBIDDEN: Failure = { error: 'env.error.forbidden' };

function mayProtect(access: Access): boolean {
  return allows(access, 'environments.protection') && permits(access, 'secrets', 'configure');
}

const templateSchema = z.object({ from: z.string().min(1).max(60), secrets: z.boolean().default(false) });

/** What a new environment takes over from another one: only the kinds of value this person may write. */
async function takenOver(access: Access, projectId: string, template: z.infer<typeof templateSchema>): Promise<CopyInput | null> {
  const source = await environmentOf(projectId, template.from);
  if (template.secrets && !(await mayCopySecrets(access, source.id))) throw new EnvError(FORBIDDEN.error);
  const kinds = [...(allows(access, 'environments.values') ? ['variable'] : []), ...(allows(access, 'secrets.values') ? ['secret'] : [])];
  const entries = await prisma.envEntry.findMany({ where: { environmentId: source.id, kind: { in: kinds } }, select: { key: true } });
  return entries.length ? { from: source.id, keys: entries.map((entry) => entry.key), secrets: template.secrets, overwrite: false } : null;
}

export interface Filled {
  copied?: number;
  waiting?: number;
  copyFailure?: Failure;
}

async function fillFrom(environment: EnvironmentWithStore, input: CopyInput, user: { id: string; name: string }): Promise<Filled> {
  try {
    const summary = await describeChange(environment, { op: 'copy', input });
    const applied = await applyChange(environment, { op: 'copy', input }, user.name);
    const waiting = await prisma.envEntry.count({ where: { environmentId: environment.id, version: 0 } });
    await audit('env.values.copy', { environment: environment.name, op: 'copy', from: summary.from, names: applied.names.slice(0, 50), count: applied.names.length, ...applied.detail }, { projectId: environment.projectId, userId: user.id });
    return { copied: applied.names.length - waiting, waiting };
  } catch (error) {
    return { copyFailure: failed(error, 'env.error.save') };
  }
}

export async function saveEnvironmentAction(projectId: string, id: string | null, input: z.input<typeof environmentInputSchema>, template: z.input<typeof templateSchema> | null = null): Promise<Failure | ({ ok: string; key?: string; moved?: number | null } & Filled)> {
  const user = await requireFeature('environments.manage', projectId, id ? { environment: id } : null);
  const parsed = environmentInputSchema.safeParse(input);
  const origin = templateSchema.nullable().safeParse(template);
  if (!parsed.success) return issue(parsed.error);
  if (!origin.success) return issue(origin.error);
  try {
    const current = id ? await environmentOf(projectId, id) : null;
    const guarded = (current?.protected ?? false) !== parsed.data.protected || (current?.revealable ?? false) !== parsed.data.revealable;
    if (guarded && !mayProtect(user.access)) return FORBIDDEN;
    if ((current?.storeId ?? null) !== parsed.data.storeId && !allows(user.access, 'secrets.stores')) return FORBIDDEN;
    const detail = { environment: parsed.data.name, stage: parsed.data.stage, protected: parsed.data.protected, revealable: parsed.data.revealable, store: parsed.data.storeId };
    if (!current) {
      const taken = origin.data ? await takenOver(user.access, projectId, origin.data) : null;
      const created = await createEnvironment(projectId, parsed.data);
      await audit('env.created', detail, { projectId, userId: user.id });
      const filled = taken ? await fillFrom(created, taken, user) : {};
      refresh();
      return { ok: 'env.created', key: created.key, ...filled };
    }
    const { moved } = await updateEnvironment(current, parsed.data, user.name);
    await audit('env.updated', { ...detail, moved }, { projectId, userId: user.id });
    refresh();
    return { ok: 'form.saved', key: current.key, moved };
  } catch (error) {
    return failed(error, 'env.error.save');
  }
}

export async function deleteEnvironmentAction(projectId: string, id: string, name: string): Promise<FormResult> {
  const user = await requireFeature('environments.manage', projectId, { environment: id });
  try {
    const environment = await environmentOf(projectId, id);
    if (name.trim() !== environment.name) return { error: 'env.error.confirmName' };
    const secrets = await prisma.envEntry.count({ where: { environmentId: id, kind: 'secret' } });
    if ((secrets && !allows(user.access, 'secrets.values.delete')) || (environment.protected && !mayProtect(user.access))) return FORBIDDEN;
    const removed = await deleteEnvironment(environment);
    await audit('env.deleted', { environment: environment.name, values: removed }, { projectId, userId: user.id });
    refresh();
    return { ok: 'env.deleted' };
  } catch (error) {
    return failed(error, 'env.error.delete');
  }
}

const id = z.string().min(1).max(60);
const changeSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('save'), id: id.nullable(), input: entryInputSchema }),
  z.object({ op: z.literal('import'), input: importInputSchema }),
  z.object({ op: z.literal('copy'), input: copyInputSchema }),
  z.object({ op: z.literal('adopt'), targetId: id, picks: adoptPicksSchema }),
  z.object({ op: z.literal('delete'), ids: z.array(id).min(1).max(500) }),
  z.object({ op: z.literal('restore'), id, version: z.number().int().min(1) }),
  z.object({ op: z.literal('deliver'), targetId: id }),
]);
const changeOptionsSchema = z.object({ note: z.string().trim().max(500, 'env.error.note').default(''), direct: z.boolean().default(false) });

async function mayChange(access: Access, change: EnvChange, summary: ChangeSummary): Promise<boolean> {
  const may = (feature: Feature) => allows(access, feature);
  if (change.op === 'deliver') {
    const target = await prisma.envTarget.findUnique({ where: { id: change.targetId }, select: { kind: true, secrets: true } });
    if (!target) return false;
    return may('environments.sync') && (!target.secrets || may('secrets.values')) && (!restartsRuntime(target.kind as TargetKind) || may('resources.revisions.change'));
  }
  if ((summary.secrets && !may(change.op === 'delete' ? 'secrets.values.delete' : 'secrets.values')) || (summary.variables && !may('environments.values'))) return false;
  if (change.op === 'adopt') return may('environments.sync') && may('secrets.values');
  return change.op !== 'copy' || !change.input.secrets || mayCopySecrets(access, change.input.from);
}

/** The secrets of a protected environment leave it only through someone who may lift that protection. */
async function mayCopySecrets(access: Access, from: string): Promise<boolean> {
  const source = await prisma.appEnvironment.findUnique({ where: { id: from }, select: { protected: true } });
  return allows(access, 'secrets.values') && (source?.protected === false || mayProtect(access));
}

export type ChangeOutcome = Failure | { ok: string; names: string[]; detail: Record<string, unknown> } | { requested: string };

export async function changeEnvironmentAction(projectId: string, environmentId: string, input: z.input<typeof changeSchema>, options: z.input<typeof changeOptionsSchema> = {}): Promise<ChangeOutcome> {
  const user = await requireAccess('environments', 'view', projectId, { environment: environmentId });
  const parsed = changeSchema.safeParse(input);
  const chosen = changeOptionsSchema.safeParse(options);
  if (!parsed.success) return issue(parsed.error);
  if (!chosen.success) return issue(chosen.error);
  const change = parsed.data as EnvChange;
  try {
    const environment = await environmentOf(projectId, environmentId);
    const summary = await describeChange(environment, change);
    if (!(await mayChange(user.access, change, summary))) return FORBIDDEN;
    const detail = { environment: environment.name, op: change.op, names: summary.names.slice(0, 50), count: summary.names.length, target: summary.target, ...(summary.from ? { from: summary.from } : {}) };
    if (environment.protected) {
      const direct = chosen.data.direct && user.role === 'OWNER';
      if (direct && !chosen.data.note) return { error: 'env.error.reason' };
      if (!direct) {
        const request = await openRequest(environment, change, user, chosen.data.note);
        await audit('env.requested', { ...detail, request: request.id }, { projectId, userId: user.id });
        refresh();
        return { requested: request.id };
      }
      await audit('env.bypassed', { ...detail, reason: chosen.data.note }, { projectId, userId: user.id });
    }
    const applied = await applyChange(environment, change, user.name);
    const record = (outcome: AppliedChange) => audit(change.op === 'deliver' ? 'env.delivered' : `env.values.${change.op}`, { ...detail, names: outcome.names.slice(0, 50), count: outcome.names.length, ...outcome.detail }, { projectId, userId: user.id });
    if (applied.later) {
      void applied.later.then(record, (error: unknown) => audit('env.deliver.failed', { target: summary.targetId, error: failed(error, 'env.error.save').error }, { projectId, userId: user.id }));
      refresh();
      return { ok: 'env.delivering', names: [], detail: {} };
    }
    await record(applied);
    refresh();
    const said = { save: 'form.saved', restore: 'form.saved', import: 'env.imported', copy: 'env.copied', adopt: 'env.adopted', delete: 'env.valuesDeleted', deliver: 'env.delivered' } as const;
    const same = change.op === 'deliver' ? 'env.alreadyCurrent' : 'env.unchanged';
    const quiet = change.op !== 'save' && change.op !== 'restore' && !applied.names.length;
    return { ok: quiet ? same : said[change.op], names: applied.names, detail: applied.detail };
  } catch (error) {
    const failure = failed(error, 'env.error.save');
    if (change.op === 'deliver') await audit('env.deliver.failed', { target: change.targetId, error: failure.error }, { projectId, userId: user.id });
    refresh();
    return failure;
  }
}

export async function entryHistoryAction(projectId: string, environmentId: string, entryId: string): Promise<{ versions: VersionView[] } | Failure> {
  const user = await requireFeature('environments.history', projectId, { environment: environmentId });
  const entry = await prisma.envEntry.findFirst({ where: { id: entryId, environmentId }, select: { kind: true } });
  if (!entry) return { error: 'env.error.entryMissing' };
  if (entry.kind === 'secret' && !permits(user.access, 'secrets', 'view')) return FORBIDDEN;
  return { versions: await entryVersions(environmentId, entryId) };
}

export async function retireVersionAction(projectId: string, environmentId: string, entryId: string, version: number): Promise<{ erased: boolean } | Failure> {
  const user = await requireFeature('environments.manage', projectId, { environment: environmentId });
  try {
    const environment = await environmentOf(projectId, environmentId);
    const entry = await prisma.envEntry.findFirst({ where: { id: entryId, environmentId } });
    if (!entry) return { error: 'env.error.entryMissing' };
    if (entry.kind === 'secret' && !allows(user.access, 'secrets.values.delete')) return FORBIDDEN;
    const outcome = await retireVersion(entry, version);
    await audit('env.version.erased', { environment: environment.name, key: entry.key, version, erased: outcome.erased }, { projectId, userId: user.id });
    return outcome;
  } catch (error) {
    return failed(error, 'env.error.save');
  }
}

export async function revealValueAction(projectId: string, environmentId: string, entryId: string, version: number | null, password: string): Promise<{ value: string } | Failure> {
  const user = await requireFeature('secrets.reveal', projectId, { environment: environmentId });
  if (typeof password !== 'string' || !password || password.length > 500) return { error: 'env.reveal.error.password' };
  try {
    const { value } = await revealValue(await environmentOf(projectId, environmentId), entryId, version, user, password);
    return { value };
  } catch (error) {
    return failed(error, 'env.error.unreadable');
  }
}

export async function saveEnvTargetAction(projectId: string, environmentId: string, targetId: string | null, input: z.input<typeof targetInputSchema>): Promise<Failure | { ok: string; id: string }> {
  const user = await requireFeature('environments.targets', projectId, targetId ? { envTarget: targetId } : { environment: environmentId });
  const parsed = targetInputSchema.safeParse(input);
  if (!parsed.success) return issue(parsed.error);
  if (parsed.data.secrets && !allows(user.access, 'secrets.targets')) return FORBIDDEN;
  if (restartsRuntime(parsed.data.kind) && !allows(user.access, 'resources.revisions.change')) return FORBIDDEN;
  try {
    const environment = await environmentOf(projectId, environmentId);
    const target = await saveTarget(environment, targetId, parsed.data);
    await audit(targetId ? 'env.target.updated' : 'env.target.created', { environment: environment.name, target: target.name, kind: target.kind, secrets: target.secrets }, { projectId, userId: user.id });
    refresh();
    return { ok: 'form.saved', id: target.id };
  } catch (error) {
    return failed(error, 'env.error.save');
  }
}

export async function deleteEnvTargetAction(projectId: string, targetId: string): Promise<FormResult> {
  const user = await requireFeature('environments.targets', projectId, { envTarget: targetId });
  const target = await prisma.envTarget.findFirst({ where: { id: targetId, projectId } });
  if (!target) return { error: 'env.error.targetMissing' };
  if (target.secrets && !allows(user.access, 'secrets.targets')) return FORBIDDEN;
  await prisma.envTarget.delete({ where: { id: targetId } });
  await audit('env.target.deleted', { target: target.name, kind: target.kind }, { projectId, userId: user.id });
  refresh();
  return { ok: 'env.target.deleted' };
}

export async function previewTargetAction(projectId: string, targetId: string): Promise<Failure | { preview: TargetPreview; warnings: string[]; containers: string[] }> {
  const user = await requireFeature('environments.sync', projectId, { envTarget: targetId });
  const target = await prisma.envTarget.findFirst({ where: { id: targetId, projectId }, select: { secrets: true } });
  if (!target) return { error: 'env.error.targetMissing' };
  if (target.secrets && !permits(user.access, 'secrets', 'view')) return FORBIDDEN;
  try {
    const { preview, warnings, detail } = await validateDelivery(targetId);
    const containers = Array.isArray(detail.containers) ? detail.containers.filter((item): item is string => typeof item === 'string') : [];
    return { preview, warnings: [...new Set([...preview.warnings, ...warnings])], containers };
  } catch (error) {
    return failed(error, 'env.error.read');
  }
}

export async function foundValuesAction(projectId: string, targetId: string): Promise<Failure | { values: FoundValue[] }> {
  const user = await requireFeature('environments.sync', projectId, { envTarget: targetId });
  if (!permits(user.access, 'secrets', 'view')) return FORBIDDEN;
  try {
    return { values: await foundValues(targetId) };
  } catch (error) {
    return failed(error, 'env.error.read');
  }
}

export async function checkPullAddressAction(projectId: string): Promise<PullAnswer> {
  await requireAccess('secrets', 'view', projectId);
  const address = publicUrl(PULL_PATH);
  return address ? askPull(address) : { state: 'lost' };
}

const serverSchema = z.object({ host: z.string().trim().regex(/^[A-Za-z0-9.:_-]+$/).max(255), port: z.number().int().min(1).max(65535) });

export async function scanServerKeysAction(projectId: string, input: z.input<typeof serverSchema>): Promise<Failure | { keys: { line: string; type: string; fingerprint: string }[] }> {
  await requireFeature('environments.targets', projectId);
  const parsed = serverSchema.safeParse(input);
  if (!parsed.success) return { error: 'env.error.host' };
  try {
    const keys = await scanHostKeys(parsed.data.host, parsed.data.port);
    return keys.length ? { keys } : { error: 'env.error.noHostKeys' };
  } catch (error) {
    return failed(error, 'env.error.noHostKeys');
  }
}

export async function githubEnvironmentsAction(projectId: string, repositoryId: string): Promise<Failure | { names: string[] }> {
  await requireFeature('environments.targets', projectId, { repository: repositoryId });
  const repository = await prisma.codeRepository.findFirst({ where: { id: repositoryId, projectId, provider: 'github' }, include: { credential: true } });
  if (!repository) return { error: 'env.error.repository' };
  try {
    return { names: (await clientOf(repository.credential).environments(repository.owner, repository.name)).map((item) => item.name) };
  } catch (error) {
    return failed(error, 'env.error.read');
  }
}

export async function githubRulesAction(projectId: string, targetId: string): Promise<Failure | { rules: GithubEnvironmentRules | null }> {
  await requireFeature('environments.protection', projectId, { envTarget: targetId });
  try {
    return { rules: await readGithubRules(await targetRow(targetId)) };
  } catch (error) {
    return failed(error, 'env.error.read');
  }
}

const rulesSchema = z.object({ waitMinutes: z.number().int().min(0).max(43_200), preventSelfReview: z.boolean(), branches: z.enum(['all', 'protected', 'custom']) });

export async function saveGithubRulesAction(projectId: string, targetId: string, input: z.input<typeof rulesSchema>): Promise<FormResult> {
  const user = await requireFeature('environments.protection', projectId, { envTarget: targetId });
  const parsed = rulesSchema.safeParse(input);
  if (!parsed.success) return { error: 'env.github.error.rules' };
  try {
    const row = await targetRow(targetId);
    const saved = await saveGithubRules(row, parsed.data);
    await audit('env.github.rules', { target: row.name, waitMinutes: saved.waitMinutes, preventSelfReview: saved.preventSelfReview, branches: saved.branches }, { projectId, userId: user.id });
    return { ok: 'form.saved' };
  } catch (error) {
    return failed(error, 'env.error.save');
  }
}

export async function saveStoreAction(projectId: string, storeId: string | null, input: z.input<typeof storeInputSchema>): Promise<FormResult> {
  const user = await requireFeature('secrets.stores', projectId, storeId ? { secretStore: storeId } : null);
  const parsed = storeInputSchema.safeParse(input);
  if (!parsed.success) return issue(parsed.error);
  try {
    const store = await saveStore(projectId, storeId, parsed.data);
    await audit(storeId ? 'env.store.updated' : 'env.store.created', { store: store.name, kind: store.kind }, { projectId, userId: user.id });
    refresh();
    return { ok: 'env.store.saved' };
  } catch (error) {
    return failed(error, 'env.store.error.check');
  }
}

export async function checkStoreAction(projectId: string, storeId: string): Promise<FormResult> {
  await requireFeature('secrets.stores', projectId, { secretStore: storeId });
  const store = await prisma.secretStore.findFirst({ where: { id: storeId, projectId } });
  if (!store) return { error: 'env.store.error.missing' };
  try {
    await storeClient(store).check();
    await prisma.secretStore.update({ where: { id: storeId }, data: { checkedAt: new Date(), checkError: null } });
    refresh();
    return { ok: 'env.store.reachable' };
  } catch (error) {
    const failure = failed(error, 'env.store.error.check');
    await prisma.secretStore.update({ where: { id: storeId }, data: { checkedAt: new Date(), checkError: failure.detail ? `${failure.error}|${failure.detail}` : failure.error } });
    refresh();
    return failure;
  }
}

export async function deleteStoreAction(projectId: string, storeId: string): Promise<FormResult> {
  const user = await requireFeature('secrets.stores', projectId, { secretStore: storeId });
  try {
    const store = await deleteStore(projectId, storeId);
    await audit('env.store.deleted', { store: store.name, kind: store.kind }, { projectId, userId: user.id });
    refresh();
    return { ok: 'env.store.deleted' };
  } catch (error) {
    return failed(error, 'env.error.delete');
  }
}

export async function createEnvTokenAction(projectId: string, environmentId: string, input: z.input<typeof envTokenInputSchema>): Promise<Failure | { token: string }> {
  const user = await requireFeature('secrets.tokens', projectId, { environment: environmentId });
  const parsed = envTokenInputSchema.safeParse(input);
  if (!parsed.success) return issue(parsed.error);
  try {
    const environment = await environmentOf(projectId, environmentId);
    const { token, row } = await createEnvToken(environment, parsed.data, user.name);
    await audit('env.token.created', { environment: environment.name, token: row.prefix, name: row.name, keys: row.keys.length, networks: row.networks, expiresAt: row.expiresAt?.toISOString() ?? null }, { projectId, userId: user.id });
    refresh();
    return { token };
  } catch (error) {
    return failed(error, 'env.error.save');
  }
}

export async function revokeEnvTokenAction(projectId: string, tokenId: string): Promise<FormResult> {
  const user = await requireFeature('secrets.tokens', projectId, { envToken: tokenId });
  const row = await revokeEnvToken(projectId, tokenId);
  if (!row) return { error: 'env.token.error.missing' };
  await audit('env.token.revoked', { token: row.prefix, name: row.name }, { projectId, userId: user.id });
  refresh();
  return { ok: 'env.token.revoked' };
}

export async function decideRequestAction(projectId: string, requestId: string, approve: boolean, note: string): Promise<FormResult> {
  const user = await requireFeature('secrets.approve', projectId, { envRequest: requestId });
  try {
    const { request, applied } = await decideRequest(projectId, requestId, user, approve, note.trim().slice(0, 500));
    await audit(approve ? 'env.request.approved' : 'env.request.rejected', { request: requestId, kind: request.kind, requestedBy: request.requestedBy, names: applied?.names.slice(0, 50) ?? [], ...(applied?.detail ?? {}) }, { projectId, userId: user.id });
    applied?.later?.catch((error: unknown) => audit('env.deliver.failed', { request: requestId, error: failed(error, 'env.error.save').error }, { projectId, userId: user.id }));
    refresh();
    return { ok: applied?.later ? 'env.delivering' : approve ? 'env.request.applied' : 'env.request.rejected' };
  } catch (error) {
    refresh();
    return failed(error, 'env.error.save');
  }
}

export async function cancelRequestAction(projectId: string, requestId: string): Promise<FormResult> {
  const user = await requireAccess('environments', 'view', projectId, { envRequest: requestId });
  try {
    await cancelRequest(projectId, requestId, user.id);
    await audit('env.request.cancelled', { request: requestId }, { projectId, userId: user.id });
    refresh();
    return { ok: 'env.request.cancelled' };
  } catch (error) {
    return failed(error instanceof EnvError ? error : null, 'env.request.error.closed');
  }
}
