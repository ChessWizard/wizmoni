export interface RunEnvVar {
  name: string;
  value?: string;
  valueSource?: { secretKeyRef?: { secret?: string; version?: string } };
}

export interface RunContainerLike {
  name?: string;
  env?: RunEnvVar[];
  [field: string]: unknown;
}

export function runContainerIndex(containers: readonly RunContainerLike[], name: string): number {
  if (!name) return containers.length ? 0 : -1;
  return containers.findIndex((container) => container.name === name);
}

export function withRunEnv(containers: readonly RunContainerLike[], name: string, set: readonly RunEnvVar[], remove: readonly string[]): RunContainerLike[] {
  const at = runContainerIndex(containers, name);
  if (at === -1) throw new Error('env.error.container');
  const wanted = new Map(set.map((item) => [item.name, item]));
  const gone = new Set(remove);
  const kept = (containers[at].env ?? []).filter((item) => !gone.has(item.name) || wanted.has(item.name)).map((item) => {
    const next = wanted.get(item.name);
    wanted.delete(item.name);
    return next ?? item;
  });
  return containers.map((container, index) => (index === at ? { ...container, env: [...kept, ...wanted.values()] } : container));
}

export interface EnvFromSource {
  secretRef?: { name?: string; optional?: boolean };
  configMapRef?: { name?: string; optional?: boolean };
  prefix?: string;
}

export interface KubeContainerLike {
  name: string;
  env?: { name: string; value?: string }[];
  envFrom?: EnvFromSource[];
}

export function withEnvFrom(current: readonly EnvFromSource[] | undefined, secretName: string | null, configName: string | null): EnvFromSource[] | null {
  const list = [...(current ?? [])];
  let changed = false;
  if (configName && !list.some((item) => item.configMapRef?.name === configName)) {
    list.push({ configMapRef: { name: configName } });
    changed = true;
  }
  if (secretName && !list.some((item) => item.secretRef?.name === secretName)) {
    list.push({ secretRef: { name: secretName } });
    changed = true;
  }
  return changed ? list : null;
}

export function shadowedBy(container: KubeContainerLike | null, names: readonly string[]): string[] {
  const direct = new Set((container?.env ?? []).map((item) => item.name));
  return names.filter((name) => direct.has(name));
}

export interface DockerInspect {
  Id: string;
  Name: string;
  Created?: string;
  Image?: string;
  State?: { Running?: boolean; Status?: string; ExitCode?: number; Error?: string; Health?: { Status?: string } };
  Config: { Env?: string[]; Hostname?: string; Labels?: Record<string, string>; Image?: string; [field: string]: unknown };
  HostConfig: { Binds?: string[] | null; Mounts?: { Target?: string }[] | null; AutoRemove?: boolean; NetworkMode?: string; [field: string]: unknown };
  Mounts?: { Type?: string; Name?: string; Destination?: string; RW?: boolean }[];
  NetworkSettings?: { Networks?: Record<string, DockerNetwork> | null };
}

interface DockerNetwork {
  NetworkID?: string;
  IPAMConfig?: unknown;
  Links?: string[] | null;
  Aliases?: string[] | null;
  DriverOpts?: Record<string, string> | null;
}

export function dockerEnv(inspect: Pick<DockerInspect, 'Config'>): { name: string; value: string }[] {
  return (inspect.Config.Env ?? []).map((line) => {
    const at = line.indexOf('=');
    return at === -1 ? { name: line, value: '' } : { name: line.slice(0, at), value: line.slice(at + 1) };
  });
}

export interface DockerRecreate {
  name: string;
  body: Record<string, unknown>;
  networks: { name: string; endpoint: Record<string, unknown> }[];
}

export function dockerRecreate(inspect: DockerInspect, set: readonly { name: string; value: string }[], remove: readonly string[]): DockerRecreate {
  const short = inspect.Id.slice(0, 12);
  const wanted = new Map(set.map((item) => [item.name, item.value]));
  const gone = new Set(remove);
  const env: string[] = [];
  for (const item of dockerEnv(inspect)) {
    const next = wanted.get(item.name);
    if (next !== undefined) env.push(`${item.name}=${next}`);
    else if (!gone.has(item.name)) env.push(`${item.name}=${item.value}`);
    wanted.delete(item.name);
  }
  for (const [name, value] of wanted) env.push(`${name}=${value}`);
  const covered = new Set([
    ...(inspect.HostConfig.Binds ?? []).map((bind) => bind.split(':')[1]),
    ...(inspect.HostConfig.Mounts ?? []).map((mount) => mount.Target),
  ]);
  const volumes = (inspect.Mounts ?? []).filter((mount) => mount.Type === 'volume' && mount.Name && mount.Destination && !covered.has(mount.Destination)).map((mount) => `${mount.Name}:${mount.Destination}${mount.RW === false ? ':ro' : ''}`);
  const shares = /^(?:container|host|none)/.test(inspect.HostConfig.NetworkMode ?? '');
  const { Hostname: hostname, ...config } = inspect.Config;
  const networks = shares
    ? []
    : Object.entries(inspect.NetworkSettings?.Networks ?? {}).map(([name, network]) => ({
        name,
        endpoint: {
          ...(network.IPAMConfig ? { IPAMConfig: network.IPAMConfig } : {}),
          ...(network.Links?.length ? { Links: network.Links } : {}),
          ...(network.DriverOpts ? { DriverOpts: network.DriverOpts } : {}),
          Aliases: (network.Aliases ?? []).filter((alias) => alias !== short),
        },
      }));
  const [first] = networks;
  return {
    name: inspect.Name.replace(/^\//, ''),
    networks,
    body: {
      ...config,
      ...(hostname && hostname !== short && !shares ? { Hostname: hostname } : {}),
      Env: env,
      HostConfig: { ...inspect.HostConfig, Binds: [...(inspect.HostConfig.Binds ?? []), ...volumes] },
      ...(first ? { NetworkingConfig: { EndpointsConfig: { [first.name]: first.endpoint } } } : {}),
    },
  };
}

export interface GithubEnvironmentRules {
  waitMinutes: number;
  preventSelfReview: boolean;
  reviewers: { type: 'User' | 'Team'; id: number; name: string }[];
  branches: 'all' | 'protected' | 'custom';
}

interface RawProtectionRule {
  type?: string;
  wait_timer?: number;
  prevent_self_review?: boolean;
  reviewers?: { type?: string; reviewer?: { id?: number; login?: string; name?: string; slug?: string } }[];
}

export function githubRules(raw: { protection_rules?: unknown; deployment_branch_policy?: unknown }): GithubEnvironmentRules {
  const rules = (Array.isArray(raw.protection_rules) ? raw.protection_rules : []) as RawProtectionRule[];
  const review = rules.find((rule) => rule.type === 'required_reviewers');
  const policy = raw.deployment_branch_policy as { protected_branches?: boolean; custom_branch_policies?: boolean } | null | undefined;
  return {
    waitMinutes: rules.find((rule) => rule.type === 'wait_timer')?.wait_timer ?? 0,
    preventSelfReview: review?.prevent_self_review ?? false,
    reviewers: (review?.reviewers ?? []).flatMap((item) => (item.reviewer?.id && (item.type === 'User' || item.type === 'Team') ? [{ type: item.type, id: item.reviewer.id, name: item.reviewer.login ?? item.reviewer.name ?? item.reviewer.slug ?? String(item.reviewer.id) }] : [])),
    branches: policy?.custom_branch_policies ? 'custom' : policy?.protected_branches ? 'protected' : 'all',
  };
}

export function githubRulesBody(rules: GithubEnvironmentRules): Record<string, unknown> {
  return {
    wait_timer: rules.waitMinutes,
    prevent_self_review: rules.preventSelfReview,
    reviewers: rules.reviewers.map((reviewer) => ({ type: reviewer.type, id: reviewer.id })),
    deployment_branch_policy: rules.branches === 'all' ? null : { protected_branches: rules.branches === 'protected', custom_branch_policies: rules.branches === 'custom' },
  };
}
