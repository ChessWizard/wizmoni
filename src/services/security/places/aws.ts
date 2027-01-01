import { xmlList, xmlNumber, xmlText } from '@/core/aws/xml';
import type { BlockNote } from '@/core/proxies/blocking/model';
import type { PlaceConfig } from '@/core/security/block-places';
import { ACL_ADDRESSES_MAX, BLOCK_NOTE, WAF_ADDRESSES_MAX, cidrText } from '@/core/security/blocks';
import type { WebAcl } from '@/core/security/cloud-places';
import { cloudPlaceName, freeInFront, letsIn, readWebAcl, seatsInFront } from '@/core/security/cloud-places';
import { awsJson, awsPages, awsQuery } from '@/services/aws/client';
import { AwsError } from '@/services/aws/send';
import { queryList } from '@/services/cloud/inventory';
import type { Applied, PlaceLook, PlannedChange } from './model';
import { PlaceError } from './model';
import type { IpVersion } from './ranges';
import { VERSIONS, cloudLook, nextRanges, rangesFor, sameRanges } from './ranges';

export const pauses = { waf: 1_500 };

const RULE = 'wizmoni-blocked';
const TURNS = 4;
const NOT_WRITTEN = new Set(['ARN', 'Capacity', 'LabelNamespace', 'ManagedByFirewallManager', 'RetrofittedByFirewallManager', 'PreProcessFirewallManagerRuleGroups', 'PostProcessFirewallManagerRuleGroups']);

interface IpSet {
  Name: string;
  Id: string;
  ARN: string;
  Addresses?: string[];
}

interface Statement {
  IPSetReferenceStatement?: { ARN?: string };
  OrStatement?: { Statements?: Statement[] };
}

interface Visibility {
  SampledRequestsEnabled?: boolean;
  CloudWatchMetricsEnabled?: boolean;
  MetricName?: string;
}

interface WafRule {
  Name: string;
  Priority: number;
  Action?: { Allow?: object; Block?: object };
  Statement?: Statement;
  VisibilityConfig?: Visibility;
}

interface WebAclDocument {
  Rules?: WafRule[];
  VisibilityConfig?: Visibility;
}

interface SetStep {
  name: string;
  version: IpVersion;
  held: { set: IpSet; lock: string } | null;
  before: string[];
  after: string[];
  added: string[];
}

interface WafPlan {
  acl: WebAcl;
  document: WebAclDocument;
  lock: string;
  sets: SetStep[];
  rule: WafRule | null;
}

type WafCall = <T>(action: string, input: object) => Promise<T>;

const coded = (error: unknown, codes: RegExp): boolean => error instanceof AwsError && codes.test(error.code);

async function again<T>(codes: RegExp, work: () => Promise<T>): Promise<T> {
  for (let turn = 1; ; turn += 1) {
    try {
      return await work();
    } catch (error) {
      if (turn >= TURNS || !coded(error, codes)) throw error;
      await new Promise((resolve) => setTimeout(resolve, pauses.waf));
    }
  }
}

function wafOf(config: PlaceConfig): { acl: WebAcl; call: WafCall } {
  const acl = readWebAcl(config.policy);
  if (!acl) throw new PlaceError({ key: 'security.place.problem.missing', params: { name: config.policy } });
  return { acl, call: (action, input) => awsJson({ credentialId: config.credentialId, region: acl.region }, 'waf', action, { Scope: acl.scope, ...input }) };
}

const setName = (acl: WebAcl, version: IpVersion): string => `wizmoni-blocked-ipv${version}-${acl.name.slice(0, 90)}-${acl.id.slice(0, 8)}`;
const setsIn = (statement: Statement | undefined): string[] => [...(statement?.IPSetReferenceStatement?.ARN ? [statement.IPSetReferenceStatement.ARN] : []), ...(statement?.OrStatement?.Statements ?? []).flatMap(setsIn)];

async function webAcl(call: WafCall, acl: WebAcl, needed: boolean): Promise<{ document: WebAclDocument; lock: string }> {
  try {
    const { WebACL: document = {}, LockToken: lock = '' } = await call<{ WebACL?: WebAclDocument; LockToken?: string }>('GetWebACL', { Name: acl.name, Id: acl.id });
    return { document, lock };
  } catch (error) {
    if (!coded(error, /NonexistentItem/)) throw error;
    if (needed) throw new PlaceError({ key: 'security.place.problem.missing', params: { name: acl.name } });
    return { document: {}, lock: '' };
  }
}

async function ipSets(call: WafCall, acl: WebAcl): Promise<Map<IpVersion, { set: IpSet; lock: string }>> {
  const listed = await awsPages((NextMarker) => call<{ IPSets?: Pick<IpSet, 'Name' | 'Id'>[]; NextMarker?: string }>('ListIPSets', { NextMarker, Limit: 100 }), (page) => page.IPSets, (page) => page.NextMarker);
  const out = new Map<IpVersion, { set: IpSet; lock: string }>();
  for (const version of VERSIONS) {
    const own = listed.find((item) => item.Name === setName(acl, version));
    if (!own) continue;
    const { IPSet: set, LockToken: lock } = await call<{ IPSet: IpSet; LockToken: string }>('GetIPSet', { Name: own.Name, Id: own.Id });
    out.set(version, { set, lock });
  }
  return out;
}

async function wafPlan(config: PlaceConfig, wanted: readonly string[], gone: readonly string[]): Promise<WafPlan> {
  const { acl, call } = wafOf(config);
  const [{ document, lock }, held] = await Promise.all([webAcl(call, acl, wanted.length > 0), ipSets(call, acl)]);
  const own = [...held.values()].map(({ set }) => set.ARN);
  const named = document.Rules?.find((rule) => rule.Name === RULE) ?? null;
  const used = setsIn(named?.Statement);
  const ours = named !== null && used.length > 0 && used.every((arn) => own.includes(arn));
  if (named && wanted.length) {
    if (!ours) throw new PlaceError({ key: 'security.place.problem.foreignRule', params: { name: RULE } });
    if (!named.Action?.Block) throw new PlaceError({ key: 'security.place.problem.disabledRule', params: { name: RULE } });
  }
  const sets = VERSIONS.map((version): SetStep => {
    const known = held.get(version) ?? null;
    const before = (known?.set.Addresses ?? []).map(cidrText);
    return { name: setName(acl, version), version, held: known, before, ...nextRanges(before, rangesFor(wanted, version), rangesFor(gone, version)) };
  });
  if (sets.some(({ after, added }) => added.length && after.length > WAF_ADDRESSES_MAX)) throw new PlaceError({ key: 'security.place.problem.full', params: { count: WAF_ADDRESSES_MAX } });
  return { acl, document, lock, sets, rule: ours ? named : null };
}

function rewritten({ acl, document, lock }: WafPlan, Rules: WafRule[]): object {
  return { ...Object.fromEntries(Object.entries(document).filter(([name]) => !NOT_WRITTEN.has(name))), Name: acl.name, Id: acl.id, Rules, LockToken: lock };
}

function seated({ document }: WafPlan): { priority: number; moved: Map<number, number> } {
  const { own, moved } = seatsInFront((document.Rules ?? []).map((rule) => rule.Priority), [], 1, 0)!;
  return { priority: own[0], moved };
}

function withRule(plan: WafPlan, arns: readonly string[]): object {
  const { priority, moved } = seated(plan);
  const { SampledRequestsEnabled = true, CloudWatchMetricsEnabled = false } = plan.document.VisibilityConfig ?? {};
  const rule: WafRule = {
    Name: RULE,
    Priority: priority,
    Statement: { OrStatement: { Statements: arns.map((ARN) => ({ IPSetReferenceStatement: { ARN } })) } },
    Action: { Block: {} },
    VisibilityConfig: { SampledRequestsEnabled, CloudWatchMetricsEnabled, MetricName: RULE },
  };
  return rewritten(plan, [rule, ...(plan.document.Rules ?? []).map((item) => ({ ...item, Priority: moved.get(item.Priority) ?? item.Priority }))]);
}

/** Rules that let somebody in before the block list is even looked at. */
function lettingIn({ document, rule }: WafPlan): BlockNote[] {
  const names = (document.Rules ?? []).filter((item) => rule && item.Action?.Allow && item.Priority < rule.Priority).map((item) => item.Name);
  return names.length ? [{ key: 'security.place.note.before', params: { names: names.join(', ') } }] : [];
}

export async function lookWaf(config: PlaceConfig, wanted: readonly string[]): Promise<PlaceLook> {
  const plan = await wafPlan(config, wanted, []);
  const { acl, sets, rule } = plan;
  const moved = rule ? 0 : seated(plan).moved.size;
  const changes: PlannedChange[] = sets.filter((item) => !item.held || item.added.length).map((item) => ({ where: acl.name, path: item.name, added: item.added, fresh: !item.held, gone: false }));
  if (!rule) changes.push({ where: acl.name, path: `${acl.name} · ${RULE}`, added: [], fresh: true, gone: false });
  return cloudLook(cloudPlaceName('aws_waf', config.account, config.policy), changes, [
    ...(moved ? [{ key: 'security.place.note.moves', params: { count: moved } }] : []),
    ...(rule ? [] : [{ key: 'security.place.note.wafPrice' }]),
    ...lettingIn(plan),
  ]);
}

async function writeWaf(config: PlaceConfig, wanted: readonly string[], gone: readonly string[]): Promise<Applied> {
  const { call } = wafOf(config);
  const plan = await wafPlan(config, wanted, gone);
  if (!wanted.length && plan.sets.every(({ held }) => !held)) return { settled: true, changed: false, notes: [] };
  const arns: string[] = [];
  let [changed, fresh] = [false, false];
  for (const { name, version, held, before, after } of plan.sets) {
    const body = { Name: name, Description: BLOCK_NOTE, Addresses: after };
    if (!held) {
      const { Summary } = await call<{ Summary: IpSet }>('CreateIPSet', { ...body, IPAddressVersion: `IPV${version}` });
      [changed, fresh] = [true, true];
      arns.push(Summary.ARN);
      continue;
    }
    arns.push(held.set.ARN);
    if (sameRanges(before, after)) continue;
    await call('UpdateIPSet', { ...body, Id: held.set.Id, LockToken: held.lock });
    changed = true;
  }
  if (!plan.rule && wanted.length) {
    try {
      await call('UpdateWebACL', withRule(plan, arns));
    } catch (error) {
      if (fresh && coded(error, /UnavailableEntity|NonexistentItem/)) return { settled: false, changed: true, notes: [] };
      throw error;
    }
    changed = true;
  }
  return { settled: true, changed, notes: lettingIn(plan) };
}

/** One rule at the front of the web ACL, which looks into two address sets of its own; the sets change, the rule stays. */
export function applyWaf(config: PlaceConfig, wanted: readonly string[], gone: readonly string[]): Promise<Applied> {
  return again(/OptimisticLock/, () => writeWaf(config, wanted, gone));
}

/** Takes the rule and its two sets away again, unless somebody else has put addresses in them. */
export async function clearWaf(config: PlaceConfig, gone: readonly string[]): Promise<void> {
  const { call } = wafOf(config);
  const plan = await wafPlan(config, [], gone);
  if (plan.sets.some(({ after }) => after.length)) {
    await applyWaf(config, [], gone);
    return;
  }
  if (plan.rule) {
    await again(/OptimisticLock/, async () => {
      const now = await wafPlan(config, [], gone);
      if (now.rule) await call('UpdateWebACL', rewritten(now, (now.document.Rules ?? []).filter((rule) => rule.Name !== RULE)));
    });
  }
  for (const { name, held, before } of plan.sets) {
    if (!held) continue;
    const { Id } = held.set;
    const emptied = before.length ? await call<{ NextLockToken?: string }>('UpdateIPSet', { Name: name, Id, Description: BLOCK_NOTE, Addresses: [], LockToken: held.lock }) : null;
    try {
      await again(/AssociatedItem/, () => call('DeleteIPSet', { Name: name, Id, LockToken: emptied?.NextLockToken ?? held.lock }));
    } catch (error) {
      if (!coded(error, /AssociatedItem|NonexistentItem/)) throw error;
    }
  }
}

const LAST_ENTRY = 32_766;

interface AclPlan {
  removed: { number: number; cidr: string }[];
  missing: { number: number; cidr: string }[];
  notes: BlockNote[];
}

async function aclPlan(config: PlaceConfig, wanted: readonly string[], gone: readonly string[]): Promise<AclPlan> {
  const [acl] = await queryList({ credentialId: config.credentialId, region: config.account }, 'ec2', 'DescribeNetworkAcls', 'networkAclSet', { 'NetworkAclId.1': config.network });
  if (!acl) throw new PlaceError({ key: 'security.place.problem.missing', params: { name: config.network } });
  const inbound = xmlList(acl, 'entrySet')
    .filter((entry) => xmlText(entry, 'egress') !== 'true')
    .map((entry) => ({ number: xmlNumber(entry, 'ruleNumber') ?? 0, cidr: cidrText(xmlText(entry, 'cidrBlock') || xmlText(entry, 'ipv6CidrBlock')), allow: xmlText(entry, 'ruleAction') === 'allow', every: xmlText(entry, 'protocol') === '-1' }))
    .filter((entry) => entry.number > 0 && entry.number <= LAST_ENTRY);
  const opening = inbound.filter((entry) => entry.allow && letsIn(entry.cidr, wanted)).sort((a, b) => a.number - b.number)[0];
  const first = opening?.number ?? LAST_ENTRY + 1;
  const denied = inbound.filter((entry) => !entry.allow && entry.every);
  const [drop, working] = [new Set(gone.map(cidrText)), new Set(denied.filter((entry) => entry.number < first).map((entry) => entry.cidr))];
  const missing = [...new Set(wanted.map(cidrText))].filter((cidr) => !working.has(cidr));
  const numbers = freeInFront(inbound.map((entry) => entry.number), first, missing.length, 1);
  if (!numbers) throw new PlaceError({ key: 'security.place.problem.noRoom', params: { name: String(first) } });
  return {
    removed: denied.filter((entry) => drop.has(entry.cidr)),
    missing: missing.map((cidr, index) => ({ number: numbers[index], cidr })),
    notes: xmlList(acl, 'associationSet').length ? [] : [{ key: 'security.place.note.unused', params: { name: config.network } }],
  };
}

export async function lookAcl(config: PlaceConfig, wanted: readonly string[]): Promise<PlaceLook> {
  const { missing, notes } = await aclPlan(config, wanted, []);
  const changes = missing.length ? [{ where: config.network, path: `${config.network} · ${missing.map((entry) => entry.number).join(', ')}`, added: missing.map((entry) => entry.cidr), fresh: true, gone: false }] : [];
  return cloudLook(cloudPlaceName('aws_acl', config.account, config.network), changes, notes);
}

/** One deny entry per address in front of the entries that let everybody in; a network ACL has room for only a few. */
export async function applyAcl(config: PlaceConfig, wanted: readonly string[], gone: readonly string[]): Promise<Applied> {
  const place = { credentialId: config.credentialId, region: config.account };
  const { removed, missing, notes } = await aclPlan(config, wanted, gone);
  for (const { number } of removed) await awsQuery(place, 'ec2', 'DeleteNetworkAclEntry', { NetworkAclId: config.network, RuleNumber: number, Egress: false });
  for (const { number, cidr } of missing) {
    try {
      await awsQuery(place, 'ec2', 'CreateNetworkAclEntry', { NetworkAclId: config.network, RuleNumber: number, Protocol: '-1', RuleAction: 'deny', Egress: false, [cidr.includes(':') ? 'Ipv6CidrBlock' : 'CidrBlock']: cidr });
    } catch (error) {
      if (coded(error, /LimitExceeded/)) throw new PlaceError({ key: 'security.place.problem.aclFull', params: { name: config.network, count: ACL_ADDRESSES_MAX } });
      throw error;
    }
  }
  return { settled: true, changed: removed.length + missing.length > 0, notes };
}
