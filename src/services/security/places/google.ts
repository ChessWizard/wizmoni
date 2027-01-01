import { ARMOR_ADDRESSES_MAX, ARMOR_FIRST_PRIORITY, ARMOR_LAST_PRIORITY, BLOCK_NOTE, FIREWALL_ADDRESSES_MAX, cidrText, firewallName } from '@/core/security/blocks';
import type { PlaceConfig } from '@/core/security/block-places';
import type { ArmorRule, FirewallRule } from '@/services/gcp/firewall';
import { addArmorRule, armorRules, createDenyRule, deleteFirewallRule, firewallRule, removeArmorRule, setArmorRanges, setDenyRanges } from '@/services/gcp/firewall';
import type { Applied, PlaceLook } from './model';
import { PlaceError } from './model';
import { VERSIONS, cloudLook, nextRanges, rangesFor, sameRanges } from './ranges';

interface FirewallStep {
  name: string;
  rule: FirewallRule | null;
  before: string[];
  after: string[];
  added: string[];
}

async function firewallSteps(config: PlaceConfig, wanted: readonly string[], gone: readonly string[]): Promise<FirewallStep[]> {
  const steps: FirewallStep[] = [];
  for (const version of VERSIONS) {
    const name = firewallName(config.network, version);
    const [add, drop] = [rangesFor(wanted, version), rangesFor(gone, version)];
    if (!add.length && !drop.length) continue;
    const rule = await firewallRule(config.credentialId, config.account, name);
    const before = rule?.sourceRanges ?? [];
    if (rule && add.length) {
      if (!rule.denied?.length || rule.direction !== 'INGRESS' || !before.length) throw new PlaceError({ key: 'security.place.problem.foreignRule', params: { name } });
      if (rule.disabled) throw new PlaceError({ key: 'security.place.problem.disabledRule', params: { name } });
    }
    const { after, added } = nextRanges(before, add, drop);
    if (after.length > FIREWALL_ADDRESSES_MAX && added.length) throw new PlaceError({ key: 'security.place.problem.full', params: { count: FIREWALL_ADDRESSES_MAX } });
    if (!sameRanges(before, after)) steps.push({ name, rule, before, after, added });
  }
  return steps;
}

export async function lookFirewall(config: PlaceConfig, wanted: readonly string[]): Promise<PlaceLook> {
  const steps = await firewallSteps(config, wanted, []);
  return cloudLook(`${config.account} · ${config.network}`, steps.map((step) => ({ where: config.account, path: step.name, added: step.added, fresh: !step.rule, gone: false })));
}

/** One deny rule per IP version and network; addresses somebody else put in it stay. */
export async function applyFirewall(config: PlaceConfig, wanted: readonly string[], gone: readonly string[]): Promise<Applied> {
  const steps = await firewallSteps(config, wanted, gone);
  for (const { name, rule, after } of steps) {
    if (!rule) await createDenyRule(config.credentialId, config.account, { name, network: config.network, ranges: after, description: BLOCK_NOTE });
    else if (after.length) await setDenyRanges(config.credentialId, config.account, name, after);
    else await deleteFirewallRule(config.credentialId, config.account, name);
  }
  return { settled: true, changed: steps.length > 0, notes: [] };
}

const rangesOf = (rule: ArmorRule) => rule.match?.config?.srcIpRanges ?? [];

function enforced(rule: ArmorRule): boolean {
  return rule.preview !== true && /^deny/.test(rule.action ?? '');
}

function own(rule: ArmorRule): boolean {
  return rule.priority >= ARMOR_FIRST_PRIORITY && rule.priority <= ARMOR_LAST_PRIORITY && rule.description === BLOCK_NOTE && rule.match?.versionedExpr === 'SRC_IPS_V1';
}

interface ArmorStep {
  priority: number;
  fresh: boolean;
  ranges: string[];
  added: string[];
}

async function armorSteps(config: PlaceConfig, wanted: readonly string[], gone: readonly string[]): Promise<ArmorStep[]> {
  const rules = await armorRules(config.credentialId, config.account, config.policy);
  const drop = new Set(gone.map(cidrText));
  const held = rules.filter(own).map((rule) => ({ rule, before: rangesOf(rule), ranges: rangesOf(rule).filter((range) => !drop.has(range)), added: [] as string[] }));
  const working = held.filter(({ rule }) => enforced(rule));
  const missing = [...new Set(wanted.map(cidrText))].filter((range) => !working.some(({ ranges }) => ranges.includes(range)));
  for (const item of working) {
    while (missing.length && item.before.length && item.ranges.length < ARMOR_ADDRESSES_MAX) {
      const range = missing.shift()!;
      item.ranges.push(range);
      item.added.push(range);
    }
  }
  const taken = new Set(rules.map((rule) => rule.priority));
  const steps: ArmorStep[] = held.filter((item) => !sameRanges(item.before, item.ranges)).map((item) => ({ priority: item.rule.priority, fresh: false, ranges: item.ranges, added: item.added }));
  for (let priority = ARMOR_FIRST_PRIORITY; missing.length; priority += 1) {
    if (priority > ARMOR_LAST_PRIORITY) throw new PlaceError({ key: 'security.place.problem.full', params: { count: (ARMOR_LAST_PRIORITY - ARMOR_FIRST_PRIORITY + 1) * ARMOR_ADDRESSES_MAX } });
    if (taken.has(priority)) continue;
    const ranges = missing.splice(0, ARMOR_ADDRESSES_MAX);
    steps.push({ priority, fresh: true, ranges, added: ranges });
  }
  return steps;
}

export async function lookArmor(config: PlaceConfig, wanted: readonly string[]): Promise<PlaceLook> {
  const steps = await armorSteps(config, wanted, []);
  return cloudLook(`${config.account} · ${config.policy}`, steps.map((step) => ({ where: config.policy, path: `${config.policy} · ${step.priority}`, added: step.added, fresh: step.fresh, gone: false })));
}

/** Rules of up to ten addresses each at the front of the policy, filled up before a new one is made. */
export async function applyArmor(config: PlaceConfig, wanted: readonly string[], gone: readonly string[]): Promise<Applied> {
  const steps = await armorSteps(config, wanted, gone);
  for (const { priority, fresh, ranges } of steps) {
    if (fresh) await addArmorRule(config.credentialId, config.account, config.policy, { priority, ranges, description: BLOCK_NOTE });
    else if (ranges.length) await setArmorRanges(config.credentialId, config.account, config.policy, priority, ranges);
    else await removeArmorRule(config.credentialId, config.account, config.policy, priority);
  }
  return { settled: true, changed: steps.length > 0, notes: [] };
}
