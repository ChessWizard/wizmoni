import { GcpError, gcpFetch } from './auth';

const COMPUTE = 'https://compute.googleapis.com/compute/v1';

export interface FirewallRule {
  name: string;
  network?: string;
  description?: string;
  direction?: string;
  priority?: number;
  disabled?: boolean;
  denied?: { IPProtocol: string; ports?: string[] }[];
  sourceRanges?: string[];
}

export interface ArmorRule {
  priority: number;
  action?: string;
  description?: string;
  preview?: boolean;
  match?: { versionedExpr?: string; config?: { srcIpRanges?: string[] } };
}

interface Operation {
  name?: string;
  status?: string;
  error?: { errors?: { code?: string; message?: string }[] };
}

function base(project: string): string {
  return `${COMPUTE}/projects/${encodeURIComponent(project)}/global`;
}

async function settled(credentialId: string | null, project: string, operation: Operation): Promise<void> {
  let current = operation;
  for (let round = 0; round < 3 && current.name && current.status !== 'DONE'; round += 1) {
    current = await gcpFetch<Operation>(credentialId, `${base(project)}/operations/${encodeURIComponent(current.name)}/wait`, { method: 'POST', quotaProject: project, timeoutMs: 130_000 });
  }
  const failure = current.error?.errors?.[0];
  if (failure) throw new Error(failure.message ?? failure.code ?? 'The change was refused.');
  if (current.name && current.status !== 'DONE') throw new Error('Google Cloud did not finish the change in time. Look at the rule there before you try again.');
}

async function orNull<T>(work: Promise<T>): Promise<T | null> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof GcpError && error.status === 404) return null;
    throw error;
  }
}

export function firewallRule(credentialId: string | null, project: string, name: string): Promise<FirewallRule | null> {
  return orNull(gcpFetch<FirewallRule>(credentialId, `${base(project)}/firewalls/${encodeURIComponent(name)}`, { quotaProject: project }));
}

export async function createDenyRule(credentialId: string | null, project: string, input: { name: string; network: string; ranges: readonly string[]; description: string }): Promise<void> {
  if (!input.ranges.length) throw new Error('A blocking rule needs at least one address.');
  const operation = await gcpFetch<Operation>(credentialId, `${base(project)}/firewalls`, {
    method: 'POST',
    quotaProject: project,
    body: { name: input.name, network: `projects/${project}/global/networks/${input.network}`, description: input.description, direction: 'INGRESS', priority: 10, denied: [{ IPProtocol: 'all' }], sourceRanges: input.ranges },
  });
  await settled(credentialId, project, operation);
}

export async function patchFirewall(credentialId: string | null, project: string, name: string, patch: Pick<FirewallRule, 'sourceRanges' | 'disabled'>): Promise<void> {
  const operation = await gcpFetch<Operation>(credentialId, `${base(project)}/firewalls/${encodeURIComponent(name)}`, { method: 'PATCH', quotaProject: project, body: patch });
  await settled(credentialId, project, operation);
}

export async function setDenyRanges(credentialId: string | null, project: string, name: string, ranges: readonly string[]): Promise<void> {
  if (!ranges.length) throw new Error('A blocking rule needs at least one address.');
  await patchFirewall(credentialId, project, name, { sourceRanges: [...ranges] });
}

export async function deleteFirewallRule(credentialId: string | null, project: string, name: string): Promise<void> {
  const operation = await orNull(gcpFetch<Operation>(credentialId, `${base(project)}/firewalls/${encodeURIComponent(name)}`, { method: 'DELETE', quotaProject: project }));
  if (operation) await settled(credentialId, project, operation);
}

export async function armorRules(credentialId: string | null, project: string, policy: string): Promise<ArmorRule[]> {
  const answer = await gcpFetch<{ rules?: ArmorRule[] }>(credentialId, `${base(project)}/securityPolicies/${encodeURIComponent(policy)}`, { quotaProject: project });
  return answer.rules ?? [];
}

export async function addArmorRule(credentialId: string | null, project: string, policy: string, input: { priority: number; ranges: readonly string[]; description: string }): Promise<void> {
  if (!input.ranges.length) throw new Error('A blocking rule needs at least one address.');
  const operation = await gcpFetch<Operation>(credentialId, `${base(project)}/securityPolicies/${encodeURIComponent(policy)}/addRule`, {
    method: 'POST',
    quotaProject: project,
    body: { priority: input.priority, action: 'deny(403)', description: input.description, match: { versionedExpr: 'SRC_IPS_V1', config: { srcIpRanges: input.ranges } } },
  });
  await settled(credentialId, project, operation);
}

export async function setArmorRanges(credentialId: string | null, project: string, policy: string, priority: number, ranges: readonly string[]): Promise<void> {
  if (!ranges.length) throw new Error('A blocking rule needs at least one address.');
  const operation = await gcpFetch<Operation>(credentialId, `${base(project)}/securityPolicies/${encodeURIComponent(policy)}/patchRule?priority=${priority}`, {
    method: 'POST',
    quotaProject: project,
    body: { match: { versionedExpr: 'SRC_IPS_V1', config: { srcIpRanges: ranges } } },
  });
  await settled(credentialId, project, operation);
}

export async function removeArmorRule(credentialId: string | null, project: string, policy: string, priority: number): Promise<void> {
  const operation = await orNull(gcpFetch<Operation>(credentialId, `${base(project)}/securityPolicies/${encodeURIComponent(policy)}/removeRule?priority=${priority}`, { method: 'POST', quotaProject: project }));
  if (operation) await settled(credentialId, project, operation);
}

async function names(credentialId: string | null, project: string, collection: string, fits: (item: { name?: string; type?: string }) => boolean): Promise<string[]> {
  const { items = [] } = await gcpFetch<{ items?: { name?: string; type?: string }[] }>(credentialId, `${base(project)}/${collection}?maxResults=500`, { quotaProject: project });
  return items.flatMap((item) => (item.name && fits(item) ? [item.name] : []));
}

export function networkNames(credentialId: string | null, project: string): Promise<string[]> {
  return names(credentialId, project, 'networks', () => true);
}

/** The security policies that look at web requests; those for network load balancers take other rules. */
export function armorPolicies(credentialId: string | null, project: string): Promise<string[]> {
  return names(credentialId, project, 'securityPolicies', ({ type }) => type !== 'CLOUD_ARMOR_NETWORK');
}
