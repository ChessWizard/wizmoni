import type { EnvRequest } from '@prisma/client';
import { allows, parseClaims } from '@/core/auth/claims';
import type { AdoptPick, CopyInput, EntryInput, ImportInput, RequestFact, TargetKind } from '@/core/environments/model';
import { canDecide, kindOf } from '@/core/environments/model';
import { restartsRuntime } from '@/core/environments/plan';
import { projectMembers } from '@/services/auth/access';
import { accessWithin, roleTemplates } from '@/services/auth/claims';
import { decryptJson, encryptJson } from '@/services/auth/crypto';
import { prisma } from '@/services/db/client';
import { notify } from '@/services/notifications/notify';
import { copyEntries, copySource } from './bulk';
import { adoptValues, deliverTarget } from './deliver';
import { EnvError, envFailure } from './errors';
import { environmentOf, importEntries, saveEntry } from './manage';
import type { EnvironmentWithStore } from './values';
import { currentValues, removeEntries, valueAt, writeValues } from './values';

export type EnvChange =
  | { op: 'save'; id: string | null; input: EntryInput }
  | { op: 'import'; input: ImportInput }
  | { op: 'copy'; input: CopyInput }
  | { op: 'adopt'; targetId: string; picks: AdoptPick[] }
  | { op: 'delete'; ids: string[] }
  | { op: 'restore'; id: string; version: number }
  | { op: 'deliver'; targetId: string };

export interface ChangeSummary {
  op: EnvChange['op'];
  names: string[];
  value: string | null;
  target: string | null;
  targetId: string | null;
  from: string | null;
  restarts: boolean;
  version: number | null;
  secrets: boolean;
  variables: boolean;
  settings: { name: string; value: string }[];
  facts: RequestFact[];
}

const SHOWN_VALUE = 300;
const shownValue = (value: string) => (value.length > SHOWN_VALUE ? `${value.slice(0, SHOWN_VALUE)}…` : value);

async function entriesOf(environment: EnvironmentWithStore, ids: readonly string[]) {
  const entries = await prisma.envEntry.findMany({ where: { environmentId: environment.id, id: { in: [...ids] } }, orderBy: { key: 'asc' } });
  if (!entries.length) throw new EnvError('env.error.entryMissing');
  return entries;
}

async function targetOf(environment: EnvironmentWithStore, id: string) {
  const target = await prisma.envTarget.findFirst({ where: { id, environmentId: environment.id } });
  if (!target) throw new EnvError('env.error.targetMissing');
  return target;
}

/** The kinds of value a change of several names touches: those it brings and those it replaces. */
async function kindsTouched(environment: EnvironmentWithStore, brought: readonly { key: string; kind: string }[], overwrite: boolean): Promise<Pick<ChangeSummary, 'secrets' | 'variables' | 'facts'>> {
  const replaced = await prisma.envEntry.findMany({ where: { environmentId: environment.id, key: { in: brought.map((item) => item.key) }, ...(overwrite ? {} : { version: 0 }) }, select: { kind: true, version: true } });
  const kinds = [...brought, ...replaced].map((item) => item.kind);
  return { secrets: kinds.includes('secret'), variables: kinds.includes('variable'), facts: replaced.some((entry) => entry.version > 0) ? ['overwrites'] : [] };
}

export async function describeChange(environment: EnvironmentWithStore, change: EnvChange): Promise<ChangeSummary> {
  const base = { op: change.op, value: null, target: null, targetId: null, from: null, restarts: false, version: null, secrets: true, variables: true, settings: [], facts: [] };
  if (change.op === 'save') {
    const current = change.id ? (await entriesOf(environment, [change.id]))[0] : null;
    const value = change.input.type === 'config' ? change.input.value : null;
    return { ...base, names: [current?.key ?? change.input.key], value: value === null ? null : shownValue(value), secrets: change.input.type !== 'config' || current?.kind === 'secret', variables: change.input.type === 'config' || current?.kind === 'variable' };
  }
  if (change.op === 'import') {
    const { entries, overwrite } = change.input;
    const settings = entries.filter((entry) => kindOf(entry.type) === 'variable').map((entry) => ({ name: entry.key, value: shownValue(entry.value) }));
    return { ...base, names: entries.map((entry) => entry.key), settings, ...(await kindsTouched(environment, entries.map((entry) => ({ key: entry.key, kind: kindOf(entry.type) })), overwrite)) };
  }
  if (change.op === 'copy') {
    const { overwrite, secrets } = change.input;
    const source = await copySource(environment, change.input);
    const plain = await currentValues(source.environment, source.entries.filter((entry) => entry.kind === 'variable'));
    const touched = await kindsTouched(environment, source.entries, overwrite);
    const brings: RequestFact[] = source.entries.some((entry) => entry.kind === 'secret') ? [secrets ? 'secretValues' : 'secretNames'] : [];
    return { ...base, names: source.entries.map((entry) => entry.key), from: source.environment.name, settings: plain.map((item) => ({ name: item.entry.key, value: shownValue(item.value) })), ...touched, facts: [...touched.facts, ...brings] };
  }
  if (change.op === 'adopt') {
    const target = await targetOf(environment, change.targetId);
    return { ...base, names: change.picks.map((pick) => pick.name), target: target.name, targetId: target.id, ...(await kindsTouched(environment, change.picks.map((pick) => ({ key: pick.name, kind: kindOf(pick.type) })), false)) };
  }
  if (change.op === 'deliver') {
    const target = await targetOf(environment, change.targetId);
    return { ...base, names: [], target: target.name, targetId: target.id, restarts: restartsRuntime(target.kind as TargetKind), secrets: target.secrets };
  }
  const entries = await entriesOf(environment, change.op === 'delete' ? change.ids : [change.id]);
  return { ...base, names: entries.map((entry) => entry.key), version: change.op === 'restore' ? change.version : null, secrets: entries.some((entry) => entry.kind === 'secret'), variables: entries.some((entry) => entry.kind === 'variable') };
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
  if (change.op === 'import' || change.op === 'copy') {
    const outcome = change.op === 'import' ? await importEntries(environment, change.input, actor) : await copyEntries(environment, change.input, actor);
    return { names: [...outcome.created, ...outcome.changed], detail: { created: outcome.created.length, changed: outcome.changed.length, kept: outcome.kept.length } };
  }
  if (change.op === 'adopt') {
    const names = await adoptValues((await targetOf(environment, change.targetId)).id, change.picks, actor);
    return { names, detail: { created: names.length } };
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
