import type { EnvRequest } from '@prisma/client';
import { allows, parseClaims } from '@/core/auth/claims';
import type { EntryInput, ImportInput, TargetKind } from '@/core/environments/model';
import { canDecide } from '@/core/environments/model';
import { restartsRuntime } from '@/core/environments/plan';
import { projectMembers } from '@/services/auth/access';
import { accessWithin, roleTemplates } from '@/services/auth/claims';
import { decryptJson, encryptJson } from '@/services/auth/crypto';
import { prisma } from '@/services/db/client';
import { notify } from '@/services/notifications/notify';
import { deliverTarget } from './deliver';
import { EnvError, envFailure } from './errors';
import { environmentOf, importEntries, saveEntry } from './manage';
import type { EnvironmentWithStore } from './values';
import { removeEntries, valueAt, writeValues } from './values';

export type EnvChange =
  | { op: 'save'; id: string | null; input: EntryInput }
  | { op: 'import'; input: ImportInput }
  | { op: 'delete'; ids: string[] }
  | { op: 'restore'; id: string; version: number }
  | { op: 'deliver'; targetId: string };

export interface ChangeSummary {
  op: EnvChange['op'];
  names: string[];
  value: string | null;
  target: string | null;
  targetId: string | null;
  restarts: boolean;
  version: number | null;
  secrets: boolean;
}

const SHOWN_VALUE = 300;

async function entriesOf(environment: EnvironmentWithStore, ids: readonly string[]) {
  const entries = await prisma.envEntry.findMany({ where: { environmentId: environment.id, id: { in: [...ids] } } });
  if (!entries.length) throw new EnvError('env.error.entryMissing');
  return entries;
}

export async function describeChange(environment: EnvironmentWithStore, change: EnvChange): Promise<ChangeSummary> {
  const base = { op: change.op, value: null, target: null, targetId: null, restarts: false, version: null, secrets: true };
  if (change.op === 'save') {
    const current = change.id ? (await entriesOf(environment, [change.id]))[0] : null;
    const value = change.input.type === 'config' ? change.input.value : null;
    return { ...base, names: [current?.key ?? change.input.key], value: value && value.length > SHOWN_VALUE ? `${value.slice(0, SHOWN_VALUE)}…` : value, secrets: change.input.type !== 'config' || current?.kind === 'secret' };
  }
  if (change.op === 'import') return { ...base, names: change.input.entries.map((entry) => entry.key), secrets: change.input.entries.some((entry) => entry.type !== 'config') };
  if (change.op === 'deliver') {
    const target = await prisma.envTarget.findFirst({ where: { id: change.targetId, environmentId: environment.id } });
    if (!target) throw new EnvError('env.error.targetMissing');
    return { ...base, names: [], target: target.name, targetId: target.id, restarts: restartsRuntime(target.kind as TargetKind), secrets: target.secrets };
  }
  const entries = await entriesOf(environment, change.op === 'delete' ? change.ids : [change.id]);
  return { ...base, names: entries.map((entry) => entry.key), version: change.op === 'restore' ? change.version : null, secrets: entries.some((entry) => entry.kind === 'secret') };
}

export interface AppliedChange {
  names: string[];
  detail: Record<string, unknown>;
  later?: Promise<AppliedChange>;
}

export const requestTiming = { answerMs: 40_000 };

async function within(work: Promise<AppliedChange>, ms: number): Promise<AppliedChange> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<AppliedChange>((resolve) => {
        timer = setTimeout(() => resolve({ names: [], detail: {}, later: work }), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function applyChange(environment: EnvironmentWithStore, change: EnvChange, actor: string | null): Promise<AppliedChange> {
  if (change.op === 'save') {
    const saved = await saveEntry(environment, change.id, change.input, actor);
    return { names: [saved.key], detail: { version: saved.version, created: saved.created, changed: saved.changed } };
  }
  if (change.op === 'import') {
    const outcome = await importEntries(environment, change.input, actor);
    return { names: [...outcome.created, ...outcome.changed], detail: { created: outcome.created.length, changed: outcome.changed.length, kept: outcome.kept.length } };
  }
  if (change.op === 'deliver') {
    const work = deliverTarget(change.targetId, actor).then((outcome) => ({ names: outcome.changes.map((item) => item.name), detail: { deliveryId: outcome.id, changes: outcome.changes.length } }));
    return within(work, requestTiming.answerMs);
  }
  if (change.op === 'delete') {
    const entries = await entriesOf(environment, change.ids);
    await removeEntries(environment, entries);
    return { names: entries.map((entry) => entry.key), detail: {} };
  }
  const [entry] = await entriesOf(environment, [change.id]);
  const [written] = await writeValues(environment, [{ entry, value: await valueAt(environment, entry, change.version) }], actor);
  return { names: [entry.key], detail: { from: change.version, version: written?.version ?? entry.version } };
}

export async function approversOf(projectId: string): Promise<string[]> {
  const [{ members, limits }, users, templates] = await Promise.all([projectMembers(projectId), prisma.user.findMany({ where: { disabled: false }, select: { id: true, claims: true } }), roleTemplates()]);
  const claims = new Map(users.map((user) => [user.id, parseClaims(user.claims)]));
  const out: string[] = [];
  for (const member of members) {
    if (member.disabled || !member.effective) continue;
    const access = accessWithin({ role: member.globalRole, claims: claims.get(member.userId) ?? {} }, { role: member.effective, own: member.own, limits }, templates);
    if (allows(access, 'secrets.approve')) out.push(member.userId);
  }
  return out;
}

export async function openRequest(environment: EnvironmentWithStore, change: EnvChange, user: { id: string; name: string }, note: string): Promise<EnvRequest> {
  const summary = await describeChange(environment, change);
  const row = await prisma.envRequest.create({
    data: { projectId: environment.projectId, environmentId: environment.id, kind: change.op, summary: { ...summary }, payload: encryptJson(change), note, requestedById: user.id, requestedBy: user.name },
  });
  const project = await prisma.project.findUnique({ where: { id: environment.projectId }, select: { slug: true } });
  await notify({
    projectId: environment.projectId,
    kind: 'environment.approval',
    severity: 'WARN',
    titleKey: 'notif.environment.approval.title',
    bodyKey: `notif.environment.approval.${change.op === 'deliver' ? 'deliver' : 'values'}`,
    params: { environment: environment.name, person: user.name, count: summary.names.length, target: summary.target ?? '' },
    link: `/p/${project?.slug ?? ''}/environments?tab=approvals`,
  }).catch(() => undefined);
  return row;
}

export async function decideRequest(projectId: string, id: string, user: { id: string; name: string }, approve: boolean, note: string): Promise<{ request: EnvRequest; applied: AppliedChange | null }> {
  const request = await prisma.envRequest.findFirst({ where: { id, projectId } });
  if (!request || request.status !== 'OPEN') throw new EnvError('env.request.error.closed');
  if (approve && !canDecide(request, user.id, await approversOf(projectId))) throw new EnvError('env.request.error.self');
  const now = new Date();
  const claimed = await prisma.envRequest.updateMany({ where: { id, status: 'OPEN' }, data: { status: approve ? 'APPLIED' : 'REJECTED', decidedById: user.id, decidedBy: user.name, decidedAt: now, decisionNote: note, ...(approve ? {} : { payload: null }) } });
  if (!claimed.count) throw new EnvError('env.request.error.closed');
  if (!approve) return { request, applied: null };
  const fail = async (error: unknown): Promise<EnvError> => {
    const failure = envFailure(error, 'env.error.save');
    await prisma.envRequest.update({ where: { id }, data: { status: 'FAILED', payload: null, error: failure.detail ? `${failure.key}|${failure.detail}` : failure.key } });
    return new EnvError(failure.key, failure.detail);
  };
  try {
    const change = decryptJson<EnvChange>(request.payload);
    if (!change) throw new EnvError('env.error.unreadable');
    const applied = await applyChange(await environmentOf(projectId, request.environmentId), change, request.requestedBy);
    await prisma.envRequest.update({ where: { id }, data: { payload: null } });
    applied.later?.catch(fail).catch(() => undefined);
    return { request, applied };
  } catch (error) {
    throw await fail(error);
  }
}

export async function cancelRequest(projectId: string, id: string, userId: string): Promise<EnvRequest> {
  const request = await prisma.envRequest.findFirst({ where: { id, projectId, requestedById: userId, status: 'OPEN' } });
  if (!request) throw new EnvError('env.request.error.closed');
  return prisma.envRequest.update({ where: { id }, data: { status: 'CANCELLED', payload: null, decidedAt: new Date() } });
}
