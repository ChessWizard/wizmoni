import { AZURE_API, readAzureId } from '@/core/azure/places';
import type { NsgRule } from '@/core/cloudsec/azure';
import type { BlockNote } from '@/core/proxies/blocking/model';
import type { PlaceConfig } from '@/core/security/block-places';
import { AZURE_RULE_ADDRESSES_MAX, AZURE_WAF_RULES_MAX, BLOCK_NOTE, NSG_ADDRESSES_MAX, cidrText } from '@/core/security/blocks';
import { cloudPlaceName, freeInFront, inPortions, isFrontDoorPolicy, letsIn, seatsInFront } from '@/core/security/cloud-places';
import type { AzureCall } from '@/services/azure/client';
import { AzureError, azureCall, azureChange, azureFinished } from '@/services/azure/client';
import type { Applied, PlaceLook } from './model';
import { PlaceError } from './model';
import type { IpVersion } from './ranges';
import { VERSIONS, cloudLook, nextRanges, rangesFor, sameRanges } from './ranges';

export const pauses = { everyMs: 2_000, mostMs: 24_000 };

const nameOf = (id: string): string => readAzureId(id)?.name ?? id;

async function read<T>(config: PlaceConfig, id: string, version: string): Promise<T> {
  try {
    return await azureCall<T>(config.credentialId, id, { version });
  } catch (error) {
    if (error instanceof AzureError && error.status === 404) throw new PlaceError({ key: 'security.place.problem.missing', params: { name: nameOf(id) } });
    throw error;
  }
}

/** Whether a change is through already, or still being carried out by Azure. */
async function change(config: PlaceConfig, path: string, call: AzureCall): Promise<boolean> {
  try {
    const { watch } = await azureChange(config.credentialId, path, call);
    return watch === null || (await azureFinished(config.credentialId, watch, pauses));
  } catch (error) {
    if (error instanceof AzureError && /OperationInProgress|RetryableError|NotInSucceededState/i.test(error.code)) throw new PlaceError({ key: 'security.place.problem.busy' });
    throw error;
  }
}

interface NsgDocument {
  properties?: { securityRules?: NsgRule[]; subnets?: unknown[]; networkInterfaces?: unknown[] };
}

interface NsgStep {
  name: string;
  priority: number;
  fresh: boolean;
  after: string[];
  added: string[];
}

const LOWEST_NSG = 100;
const HIGHEST_NSG = 4_096;

const sourcesOf = ({ properties = {} }: NsgRule): string[] => [properties.sourceAddressPrefix ?? '', ...(properties.sourceAddressPrefixes ?? [])].filter(Boolean);
const groupRule = (version: IpVersion): string => `wizmoni-blocked-ipv${version}`;

async function nsgPlan(config: PlaceConfig, wanted: readonly string[], gone: readonly string[]): Promise<{ steps: NsgStep[]; notes: BlockNote[] }> {
  const { properties = {} } = await read<NsgDocument>(config, config.network, AZURE_API.network);
  const inbound = (properties.securityRules ?? []).filter((rule) => rule.properties?.direction === 'Inbound');
  const taken = inbound.map((rule) => rule.properties?.priority ?? 0);
  const steps: NsgStep[] = [];
  const before = new Set<string>();
  for (const version of VERSIONS) {
    const name = groupRule(version);
    const [add, drop] = [rangesFor(wanted, version), rangesFor(gone, version)];
    if (!add.length && !drop.length) continue;
    const own = properties.securityRules?.find((rule) => rule.name === name);
    if (own && add.length && (own.properties?.access !== 'Deny' || own.properties.direction !== 'Inbound')) throw new PlaceError({ key: 'security.place.problem.foreignRule', params: { name } });
    const held = own ? sourcesOf(own).map(cidrText) : [];
    const { after, added } = nextRanges(held, add, drop);
    if (added.length && after.length > NSG_ADDRESSES_MAX) throw new PlaceError({ key: 'security.place.problem.full', params: { count: NSG_ADDRESSES_MAX } });
    const opening = inbound.filter((rule) => rule.properties?.access === 'Allow' && sourcesOf(rule).some((source) => letsIn(source, add))).sort((a, b) => (a.properties?.priority ?? 0) - (b.properties?.priority ?? 0));
    const kept = own?.properties?.priority;
    if (kept !== undefined) for (const rule of opening) if ((rule.properties?.priority ?? 0) < kept) before.add(rule.name ?? '');
    if (own && sameRanges(held, after)) continue;
    if (!own && !after.length) continue;
    const [priority] = kept === undefined ? (freeInFront(taken, opening[0]?.properties?.priority ?? HIGHEST_NSG + 1, 1, LOWEST_NSG) ?? []) : [kept];
    if (priority === undefined) throw new PlaceError({ key: 'security.place.problem.noRoom', params: { name: opening[0]?.name ?? '' } });
    if (!own) taken.push(priority);
    steps.push({ name, priority, fresh: !own, after, added });
  }
  const unused = !properties.subnets?.length && !properties.networkInterfaces?.length;
  return {
    steps,
    notes: [
      ...(unused ? [{ key: 'security.place.note.unused', params: { name: nameOf(config.network) } }] : []),
      ...(before.size ? [{ key: 'security.place.note.before', params: { names: [...before].join(', ') } }] : []),
    ],
  };
}

export async function lookNsg(config: PlaceConfig, wanted: readonly string[]): Promise<PlaceLook> {
  const { steps, notes } = await nsgPlan(config, wanted, []);
  const group = nameOf(config.network);
  return cloudLook(cloudPlaceName('azure_nsg', config.account, config.network), steps.map((step) => ({ where: group, path: `${group} · ${step.name}`, added: step.added, fresh: step.fresh, gone: false })), notes);
}

/** One deny rule per IP version, at a free number in front of the first rule that lets everybody in. */
export async function applyNsg(config: PlaceConfig, wanted: readonly string[], gone: readonly string[]): Promise<Applied> {
  const { steps, notes } = await nsgPlan(config, wanted, gone);
  for (const { name, priority, after } of steps) {
    const path = `${config.network}/securityRules/${name}`;
    const properties = { description: BLOCK_NOTE, direction: 'Inbound', access: 'Deny', priority, protocol: '*', sourceAddressPrefixes: after, sourcePortRange: '*', destinationAddressPrefix: '*', destinationPortRange: '*' };
    const done = after.length ? await change(config, path, { version: AZURE_API.network, method: 'PUT', body: { properties } }) : await change(config, path, { version: AZURE_API.network, method: 'DELETE' });
    if (!done) return { settled: false, changed: true, notes };
  }
  return { settled: true, changed: steps.length > 0, notes };
}

interface Condition {
  matchVariables?: { variableName?: string }[];
  matchVariable?: string;
  matchValues?: string[];
  matchValue?: string[];
}

interface WafRule {
  name?: string;
  priority: number;
  action?: string;
  state?: string;
  enabledState?: string;
  matchConditions?: Condition[];
}

interface WafPolicy {
  properties?: {
    policySettings?: { mode?: string; state?: string; enabledState?: string };
    customRules?: WafRule[] | { rules?: WafRule[] };
    [name: string]: unknown;
  };
  [name: string]: unknown;
}

interface Flavour {
  version: string;
  highest: number | undefined;
  variables: readonly string[];
  uses: readonly string[];
  rule: (name: string, priority: number, variable: string, addresses: string[]) => WafRule & { ruleType: string };
}

const GATEWAY: Flavour = {
  version: AZURE_API.gatewayWaf,
  highest: 100,
  variables: ['RemoteAddr'],
  uses: ['applicationGateways', 'applicationGatewayForContainers', 'httpListeners', 'pathBasedRules'],
  rule: (name, priority, variableName, matchValues) => ({ name, priority, state: 'Enabled', ruleType: 'MatchRule', action: 'Block', matchConditions: [{ matchVariables: [{ variableName }], operator: 'IPMatch', negationConditon: false, matchValues } as Condition] }),
};

const FRONT_DOOR: Flavour = {
  version: AZURE_API.frontDoorWaf,
  highest: undefined,
  variables: ['SocketAddr', 'RemoteAddr'],
  uses: ['frontendEndpointLinks', 'routingRuleLinks', 'securityPolicyLinks'],
  rule: (name, priority, matchVariable, matchValue) => ({ name, priority, enabledState: 'Enabled', ruleType: 'MatchRule', action: 'Block', matchConditions: [{ matchVariable, operator: 'IPMatch', negateCondition: false, matchValue } as Condition] }),
};

const OWN_RULE = /^wizmoniBlocked(?:RemoteAddr|SocketAddr)\d+$/;
const READ_ONLY = new Set(['id', 'name', 'type', 'etag', 'systemData', 'provisioningState', 'resourceState', 'resourceGuid', ...GATEWAY.uses, ...FRONT_DOOR.uses]);

const writable = (value: object): object => Object.fromEntries(Object.entries(value).filter(([name]) => !READ_ONLY.has(name)));
const rulesOf = (policy: WafPolicy): WafRule[] => {
  const rules = policy.properties?.customRules;
  return (Array.isArray(rules) ? rules : rules?.rules) ?? [];
};
const heldBy = (rule: WafRule): string[] => (rule.matchConditions ?? []).flatMap((item) => item.matchValues ?? item.matchValue ?? []).map(cidrText);

interface PolicyStep {
  name: string;
  priority: number;
  variable: string;
  addresses: string[];
  added: string[];
  fresh: boolean;
}

interface PolicyPlan {
  flavour: Flavour;
  policy: WafPolicy;
  others: WafRule[];
  steps: PolicyStep[];
  moved: Map<number, number>;
  changed: boolean;
  notes: BlockNote[];
}

async function policyPlan(config: PlaceConfig, wanted: readonly string[], gone: readonly string[]): Promise<PolicyPlan> {
  const flavour = isFrontDoorPolicy(config.policy) ? FRONT_DOOR : GATEWAY;
  const policy = await read<WafPolicy>(config, config.policy, flavour.version);
  const name = nameOf(config.policy);
  const { policySettings = {}, ...properties } = policy.properties ?? {};
  const rules = rulesOf(policy);
  const own = rules.filter((rule) => OWN_RULE.test(rule.name ?? ''));
  const others = rules.filter((rule) => !own.includes(rule));
  if (wanted.length) {
    if ((policySettings.state ?? policySettings.enabledState) === 'Disabled') throw new PlaceError({ key: 'security.place.problem.disabledPolicy', params: { name } });
    if (policySettings.mode === 'Detection') throw new PlaceError({ key: 'security.place.problem.detection', params: { name } });
    const off = own.find((rule) => (rule.state ?? rule.enabledState) === 'Disabled' || rule.action !== 'Block');
    if (off) throw new PlaceError({ key: 'security.place.problem.disabledRule', params: { name: off.name ?? '' } });
  }
  const { after, added } = nextRanges([...new Set(own.flatMap(heldBy))], [...new Set(wanted.map(cidrText))], gone.map(cidrText));
  const most = AZURE_RULE_ADDRESSES_MAX * AZURE_WAF_RULES_MAX;
  if (added.length && after.length > most) throw new PlaceError({ key: 'security.place.problem.full', params: { count: most } });
  const targets = flavour.variables.flatMap((variable) => inPortions(after, AZURE_RULE_ADDRESSES_MAX).map((addresses, index) => ({ name: `wizmoniBlocked${variable}${index + 1}`, variable, addresses })));
  const known = new Map(own.map((rule) => [rule.name ?? '', rule]));
  const kept = targets.flatMap((item) => known.get(item.name)?.priority ?? []);
  const seats = seatsInFront(others.map((rule) => rule.priority), kept, targets.length - kept.length, 1, flavour.highest);
  if (!seats) throw new PlaceError({ key: 'security.place.problem.rulesFull', params: { name, count: flavour.highest ?? 0 } });
  const free = [...seats.own];
  const steps = targets.map(({ name: rule, variable, addresses }): PolicyStep => {
    const present = known.get(rule);
    const held = present ? heldBy(present) : [];
    return { name: rule, variable, addresses, added: addresses.filter((range) => !held.includes(range)), fresh: !present, priority: present?.priority ?? free.shift()! };
  });
  const last = kept.length ? Math.max(...kept) : 0;
  const open = others.filter((rule) => rule.action === 'Allow' && rule.priority < last).map((rule) => rule.name ?? String(rule.priority));
  return {
    flavour,
    policy,
    others,
    steps,
    moved: seats.moved,
    changed: own.length !== steps.length || steps.some((step) => step.fresh || !sameRanges(heldBy(known.get(step.name)!), step.addresses)),
    notes: [
      ...(flavour.uses.every((field) => !(properties[field] as unknown[] | undefined)?.length) ? [{ key: 'security.place.note.unused', params: { name } }] : []),
      ...(open.length ? [{ key: 'security.place.note.before', params: { names: open.join(', ') } }] : []),
    ],
  };
}

export async function lookPolicy(config: PlaceConfig, wanted: readonly string[]): Promise<PlaceLook> {
  const { steps, moved, notes } = await policyPlan(config, wanted, []);
  const name = nameOf(config.policy);
  return cloudLook(
    cloudPlaceName('azure_waf', config.account, config.policy),
    steps.filter((step) => step.fresh || step.added.length).map((step) => ({ where: name, path: `${name} · ${step.name}`, added: step.added, fresh: step.fresh, gone: false })),
    [...(moved.size ? [{ key: 'security.place.note.moves', params: { count: moved.size } }] : []), ...notes],
  );
}

/** Rules of up to 500 addresses at the front of a WAF policy. Azure takes a policy only as a whole, so all of it is sent back as it was read. */
export async function applyPolicy(config: PlaceConfig, wanted: readonly string[], gone: readonly string[]): Promise<Applied> {
  const { flavour, policy, others, steps, moved, changed, notes } = await policyPlan(config, wanted, gone);
  if (!changed) return { settled: true, changed: false, notes };
  const rules = [...others.map((rule) => ({ ...rule, priority: moved.get(rule.priority) ?? rule.priority })), ...steps.map((step) => flavour.rule(step.name, step.priority, step.variable, step.addresses))];
  const body = { ...writable(policy), properties: { ...writable(policy.properties ?? {}), customRules: flavour === FRONT_DOOR ? { rules } : rules } };
  return { settled: await change(config, config.policy, { version: flavour.version, method: 'PUT', body }), changed: true, notes };
}
