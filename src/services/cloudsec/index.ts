import type { CloudRepair, Prisma } from '@prisma/client';
import { inPool } from '@/core/async/pool';
import { awsHome } from '@/core/aws/places';
import type { SecurityEvent } from '@/core/cloudsec/events';
import { AWS_EVENT_SOURCES, AZURE_EVENT_PROVIDERS, GCP_EVENT_FILTER, securityEvents } from '@/core/cloudsec/events';
import type { CloudGuard, CloudIssue, CloudReading, CloudScope, PartReading, Repair } from '@/core/cloudsec/model';
import { DAY } from '@/core/cloudsec/model';
import type { RepairId } from '@/core/cloudsec/repairs';
import { isRepairId, repairCommand, repairFacts } from '@/core/cloudsec/repairs';
import { describeError } from '@/core/format/errors';
import { parseRange, rangeText } from '@/core/net/cidr';
import type { AccountRead } from '@/core/security/cloud';
import type { CloudId } from '@/core/providers/registry';
import { trailChange } from '@/core/cloud/activity';
import type { CloudAccount } from '@/services/cloud/accounts';
import { cloudAccounts } from '@/services/cloud/accounts';
import { azureActivity, gcpActivity, trailEvents } from '@/services/cloud/activity';
import { prisma } from '@/services/db/client';
import { cachedFor, forgetReads } from '@/services/platforms/cached';
import { securitySettings } from '@/services/security/scan';
import { readAws } from './aws';
import { readAzure } from './azure';
import { readGoogle } from './gcp';
import { failureState } from './parts';
import { AWS_MENDERS } from './repairs/aws';
import { AZURE_MENDERS } from './repairs/azure';
import { GCP_MENDERS } from './repairs/gcp';
import type { Kept, Mender, RepairContext } from './repairs/model';
import { RepairRefusal } from './repairs/model';

const READING_MS = 10 * 60_000;
const EVENTS_MS = 5 * 60_000;
const EVENTS_MOST = 300;
const LOG_MOST = 100;
const SOURCES_MOST = 50;
const ACCEPTED = 'accept';
export const EVENT_DAYS = [7, 30] as const;

const MENDERS: Record<RepairId, Mender> = { ...GCP_MENDERS, ...AWS_MENDERS, ...AZURE_MENDERS };

export interface AccountChoice {
  key: string;
  cloud: CloudId;
  place: string;
  label: string;
}

export interface RepairOffer {
  id: RepairId;
  command: string;
}

export interface IssueView extends Omit<CloudIssue, 'repairs'> {
  repairs: RepairOffer[];
  /** When wizmoni last repaired it, for clouds that need a moment to show it. */
  repairedAt: number | null;
}

export interface AcceptedIssue extends IssueView {
  accepted: { id: string; note: string; by: string; at: number; until: number | null };
}

export interface GuardView extends Omit<CloudGuard, 'repair'> {
  repair: RepairOffer | null;
}

export interface AccountView {
  account: AccountChoice & { title: string };
  at: number;
  issues: IssueView[];
  accepted: AcceptedIssue[];
  parts: PartReading[];
  guards: GuardView[];
}

export interface RepairRow {
  id: string;
  cloud: CloudId;
  account: string;
  region: string;
  repair: RepairId;
  name: string;
  by: string;
  at: number;
  undoable: boolean;
  undoneAt: number | null;
  undoneBy: string;
}

const keyOf = ({ cloud, credentialId, place }: CloudAccount): string => `${cloud}:${credentialId ?? ''}:${place}`;
const readingKey = (account: CloudAccount): string => `cloudsec:${keyOf(account)}:`;
const choiceOf = (account: CloudAccount): AccountChoice => ({ key: keyOf(account), cloud: account.cloud, place: account.place, label: account.label });

export async function securityAccounts(projectId: string): Promise<AccountChoice[]> {
  return (await cloudAccounts(projectId)).filter((account) => account.credentialId).map(choiceOf);
}

async function accountFor(projectId: string, key: string): Promise<CloudAccount> {
  const found = (await cloudAccounts(projectId)).find((account) => keyOf(account) === key);
  if (!found) throw new RepairRefusal('cloudsec.error.account');
  return found;
}

/** Everything wizmoni looks at in one account; the answer is kept for ten minutes, because it takes dozens of requests. */
async function readAccount(projectId: string, account: CloudAccount, fresh = false): Promise<CloudReading> {
  const { cloud, credentialId, place } = account;
  const { keyRotationDays: limitDays } = await securitySettings(projectId);
  if (fresh) forgetReads(readingKey(account));
  return cachedFor(`${readingKey(account)}${limitDays}`, READING_MS, () => {
    const now = Date.now();
    if (cloud === 'aws') return readAws({ credentialId, region: place }, limitDays, now);
    return cloud === 'azure' ? readAzure(credentialId, place, now) : readGoogle(credentialId, place, limitDays, now);
  });
}

const GUARD = 'guard|';
const REPAIRED_MS = 15 * 60_000;

const isAccepted = (row: CloudRepair, now: number): boolean => row.repair === ACCEPTED && !row.undoneAt && (!row.until || row.until.getTime() > now);

export async function acceptedIssues(projectId: string, now = Date.now()): Promise<Set<string>> {
  const rows = await prisma.cloudRepair.findMany({ where: { projectId, repair: ACCEPTED, undoneAt: null } });
  return new Set(rows.filter((row) => isAccepted(row, now)).map((row) => row.issue));
}

export async function accountView(projectId: string, key: string, fresh = false): Promise<AccountView> {
  const account = await accountFor(projectId, key);
  const [reading, rows] = await Promise.all([readAccount(projectId, account, fresh), prisma.cloudRepair.findMany({ where: { projectId, undoneAt: null }, orderBy: { createdAt: 'desc' } })]);
  const now = Date.now();
  const accepted = new Map(rows.filter((row) => isAccepted(row, now)).map((row) => [row.issue, row]));
  const repaired = new Map(rows.filter((row) => row.repair !== ACCEPTED && now - row.createdAt.getTime() < REPAIRED_MS).map((row) => [row.issue, row.createdAt.getTime()]));
  const views = reading.issues.map(({ repairs, ...issue }): IssueView => ({ ...issue, repairs: repairs.map((repair) => ({ id: repair.id, command: repairCommand(reading, repair) })), repairedAt: repaired.get(issue.key) ?? null }));
  return {
    account: { ...choiceOf(account), title: reading.title },
    at: reading.at,
    issues: views.filter((issue) => !accepted.has(issue.key)),
    accepted: views.flatMap((issue) => {
      const row = accepted.get(issue.key);
      return row ? [{ ...issue, accepted: { id: row.id, note: row.note, by: row.by, at: row.createdAt.getTime(), until: row.until?.getTime() ?? null } }] : [];
    }),
    parts: reading.parts,
    guards: reading.guards.map(({ id, on, repair }) => ({ id, on, repair: repair ? { id: repair.id, command: repairCommand(reading, repair) } : null })),
  };
}

/** The changes of the last days that moved a border of the account, newest first. */
export async function accountEvents(projectId: string, key: string, days: number): Promise<SecurityEvent[]> {
  const account = await accountFor(projectId, key);
  const { cloud, credentialId, place } = account;
  return cachedFor(`cloudsec-events:${keyOf(account)}:${days}`, EVENTS_MS, async () => {
    const to = Date.now();
    const range = { from: to - days * DAY, to };
    if (cloud === 'gcp') return securityEvents(cloud, await gcpActivity(credentialId, place, range, { methods: GCP_EVENT_FILTER }, EVENTS_MOST));
    if (cloud === 'azure') {
      const found = await Promise.all(AZURE_EVENT_PROVIDERS.map((provider) => azureActivity(credentialId, place, range, { provider }, EVENTS_MOST)));
      return securityEvents(cloud, found.flat()).sort((a, b) => b.at - a.at).slice(0, EVENTS_MOST);
    }
    const home = awsHome(place);
    const asked = [...(['iam.amazonaws.com', 'signin.amazonaws.com'] as const).map((source) => ({ region: home, source })), ...AWS_EVENT_SOURCES.map((source) => ({ region: place, source }))];
    const events = [];
    for (const { region, source } of asked) events.push(...(await trailEvents({ credentialId, region }, 'EventSource', source, range, 1)));
    return securityEvents(cloud, events.map(trailChange)).sort((a, b) => b.at - a.at).slice(0, EVENTS_MOST);
  });
}

/** Addresses a rule is narrowed to: written the way clouds want them, and never the whole internet again. */
export function readSources(lines: readonly string[]): string[] {
  const wanted = [...new Set(lines.map((line) => line.trim()).filter(Boolean))];
  if (!wanted.length) throw new RepairRefusal('cloudsec.error.sources.none');
  if (wanted.length > SOURCES_MOST) throw new RepairRefusal('cloudsec.error.sources.many', { count: SOURCES_MOST });
  return wanted.map((text) => {
    const range = parseRange(text);
    if (!range) throw new RepairRefusal('cloudsec.error.sources.invalid', { address: text });
    if (range.bits < (range.version === 4 ? 8 : 16)) throw new RepairRefusal('cloudsec.error.sources.wide', { address: text });
    const written = rangeText(range);
    return written.includes('/') ? written : `${written}/${range.bits}`;
  });
}

interface Wanted {
  rule: string;
  name: string;
  repair: Repair;
}

function wantedRepair(reading: CloudReading, issueKey: string, id: RepairId): Wanted {
  if (issueKey.startsWith(GUARD)) {
    const guard = reading.guards.find((item) => item.id === issueKey.slice(GUARD.length));
    if (guard?.repair?.id !== id) throw new RepairRefusal('cloudsec.error.settled');
    return { rule: 'guard', name: guard.id, repair: guard.repair };
  }
  const issue = reading.issues.find((item) => item.key === issueKey);
  const repair = issue?.repairs.find((item) => item.id === id);
  if (!issue || !repair) throw new RepairRefusal('cloudsec.error.settled');
  return { rule: issue.rule, name: issue.name, repair };
}

export interface RepairOrder {
  account: string;
  issue: string;
  repair: string;
  sources: readonly string[];
  by: string;
}

const scopeOf = (reading: CloudReading): CloudScope => ({ cloud: reading.cloud, account: reading.account, region: reading.region });

/** Carries out one repair. The browser names the issue and the repair; what they touch comes from wizmoni's own reading. */
export async function repairIssue(projectId: string, order: RepairOrder): Promise<RepairRow> {
  if (!isRepairId(order.repair)) throw new RepairRefusal('cloudsec.error.settled');
  const account = await accountFor(projectId, order.account);
  const reading = await readAccount(projectId, account);
  const { rule, name, repair } = wantedRepair(reading, order.issue, order.repair);
  const sources = repairFacts(repair.id).asks === 'sources' ? readSources(order.sources) : [];
  const context: RepairContext = { projectId, credentialId: account.credentialId, scope: scopeOf(reading) };
  const row = await prisma.cloudRepair.create({ data: { projectId, ...context.scope, credentialId: account.credentialId, issue: order.issue, rule, repair: repair.id, name, by: order.by, detail: { args: repair.args } } });
  try {
    const kept = await MENDERS[repair.id].apply(context, repair.args, sources);
    const done = await prisma.cloudRepair.update({ where: { id: row.id }, data: { detail: { args: repair.args, kept: kept as Prisma.InputJsonObject, ...(sources.length ? { sources } : {}) } } });
    return rowOf(done);
  } catch (error) {
    await prisma.cloudRepair.delete({ where: { id: row.id } });
    throw error;
  } finally {
    forgetReads(readingKey(account));
  }
}

export async function undoRepair(projectId: string, id: string, by: string): Promise<RepairRow> {
  const row = await prisma.cloudRepair.findFirst({ where: { id, projectId, undoneAt: null } });
  const mender = row && isRepairId(row.repair) && repairFacts(row.repair).undo ? MENDERS[row.repair] : null;
  if (!row || !mender?.undo) throw new RepairRefusal('cloudsec.error.undo');
  const { args = {}, kept = {} } = row.detail as { args?: Record<string, string>; kept?: Kept };
  await mender.undo({ projectId, credentialId: row.credentialId, scope: { cloud: row.cloud as CloudId, account: row.account, region: row.region } }, args, kept);
  forgetReads('cloudsec:');
  return rowOf(await prisma.cloudRepair.update({ where: { id }, data: { undoneAt: new Date(), undoneBy: by } }));
}

export async function acceptIssue(projectId: string, input: { account: string; issue: string; note: string; days: number | null; by: string }): Promise<{ name: string }> {
  const account = await accountFor(projectId, input.account);
  const reading = await readAccount(projectId, account);
  const issue = reading.issues.find((item) => item.key === input.issue);
  if (!issue) throw new RepairRefusal('cloudsec.error.settled');
  await prisma.cloudRepair.create({ data: { projectId, ...scopeOf(reading), credentialId: account.credentialId, issue: issue.key, rule: issue.rule, repair: ACCEPTED, name: issue.name, note: input.note, by: input.by, until: input.days === null ? null : new Date(Date.now() + input.days * DAY) } });
  return { name: issue.name };
}

export async function reopenIssue(projectId: string, id: string, by: string): Promise<{ name: string }> {
  const row = await prisma.cloudRepair.findFirst({ where: { id, projectId, repair: ACCEPTED, undoneAt: null } });
  if (!row) throw new RepairRefusal('cloudsec.error.settled');
  await prisma.cloudRepair.update({ where: { id }, data: { undoneAt: new Date(), undoneBy: by } });
  return { name: row.name };
}

function rowOf(row: CloudRepair): RepairRow {
  const repair = row.repair as RepairId;
  return { id: row.id, cloud: row.cloud as CloudId, account: row.account, region: row.region, repair, name: row.name, by: row.by, at: row.createdAt.getTime(), undoable: isRepairId(repair) && repairFacts(repair).undo && !row.undoneAt, undoneAt: row.undoneAt?.getTime() ?? null, undoneBy: row.undoneBy ?? '' };
}

/** What wizmoni itself changed in the project's accounts, newest first. */
export async function repairLog(projectId: string): Promise<RepairRow[]> {
  const rows = await prisma.cloudRepair.findMany({ where: { projectId, repair: { not: ACCEPTED } }, orderBy: { createdAt: 'desc' }, take: LOG_MOST });
  return rows.map(rowOf);
}

/** Every account of the project, for a security scan; one that cannot be reached at all is told by its error. */
export async function readAccounts(projectId: string): Promise<AccountRead[]> {
  const accounts = (await cloudAccounts(projectId)).filter((account) => account.credentialId);
  return inPool(accounts, 2, (account) =>
    readAccount(projectId, account).then(
      (reading): AccountRead => ({ label: account.label, reading, error: null, denied: false }),
      (error: unknown): AccountRead => ({ label: account.label, reading: null, error: describeError(error).slice(0, 300), denied: failureState(error) === 'denied' }),
    ),
  );
}
