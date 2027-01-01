import type { ResourceKind } from '../resources/kinds';
import type { CheckOutcome } from './checks';
import { failed, passed, skipped } from './checks';
import { listed } from './stores';

export interface PublishedPort {
  port: number;
  inside: number;
  address: string;
}

export interface RuntimeFacts {
  platform: 'docker' | 'kubernetes' | 'cloud_run' | 'aws_ecs' | 'aws_lambda' | 'azure_container_app' | 'azure_app_service';
  name: string;
  image: string;
  user: string | null;
  privileged: boolean;
  hostNetwork: boolean;
  hostPid: boolean;
  hostPaths: string[];
  capabilities: string[];
  unconfined: boolean;
  memoryLimit: boolean | null;
  published: PublishedPort[];
  plainSecrets: string[];
  writableRoot: boolean | null;
  gainsRights: boolean | null;
  shares: string[];
  token: { account: string; mounted: boolean } | null;
}

export const SECRET_NAME = /^(PG|MYSQL|REDIS|REDISCLI)(PASSWORD|_?AUTH)$|(^|_)(PASSWORD|PASSWD|PASS|PWD|SECRET|TOKEN|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY|ENCRYPTION_?KEY|MASTERKEY|MASTER_?KEY|CREDENTIALS?|DSN|DATABASE_URL|CONNECTION_STRING)($|_)/i;
const NOT_SECRET = /(_FILE|_PATH|_URL_PREFIX|_ALGORITHM|_LENGTH|_TTL|_EXPIRES?(_IN)?|_ID|_NAME|_HEADER|_ISSUER|_ENABLED)$/i;
const NO_CREDENTIAL_URL = /^[a-z][a-z0-9+.-]*:\/\/[^@/]*(\/|$)/i;
const CREDENTIAL_URL = /^[a-z][a-z0-9+.-]*:\/\/[^/@\s]*:[^/@\s]+@/i;

export function secretNames(pairs: readonly { name: string; value: string }[]): string[] {
  return pairs.filter(({ name, value }) => CREDENTIAL_URL.test(value) || (value !== '' && SECRET_NAME.test(name) && !NOT_SECRET.test(name) && !(/URL|DSN|CONNECTION/i.test(name) && NO_CREDENTIAL_URL.test(value)))).map(({ name }) => name);
}

type Raw = Record<string, unknown>;
const raw = (value: unknown): Raw => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Raw) : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

export function dockerFacts(inspect: unknown): RuntimeFacts {
  const value = raw(inspect);
  const config = raw(value.Config);
  const host = raw(value.HostConfig);
  const env = list(config.Env).map((line) => {
    const item = String(line);
    const at = item.indexOf('=');
    return { name: at < 0 ? item : item.slice(0, at), value: at < 0 ? '' : item.slice(at + 1) };
  });
  const mounts = list(value.Mounts).map((mount) => raw(mount)).filter((mount) => mount.Type === 'bind').map((mount) => text(mount.Source));
  const binds = list(host.Binds).map((bind) => String(bind).split(':')[0]).filter((source) => source.startsWith('/'));
  const ports = { ...raw(host.PortBindings), ...raw(raw(value.NetworkSettings).Ports) };
  const published = Object.entries(ports).flatMap(([inside, bindings]) =>
    list(bindings).map((binding) => {
      const item = raw(binding);
      return { inside: Number(inside.split('/')[0]), port: Number(item.HostPort) || 0, address: text(item.HostIp) || '0.0.0.0' };
    }),
  );
  return {
    platform: 'docker',
    name: text(value.Name).replace(/^\//, ''),
    image: text(config.Image),
    user: text(config.User),
    privileged: host.Privileged === true,
    hostNetwork: host.NetworkMode === 'host',
    hostPid: host.PidMode === 'host',
    hostPaths: [...new Set([...mounts, ...binds])],
    capabilities: list(host.CapAdd).map((item) => String(item).replace(/^CAP_/, '')),
    unconfined: list(host.SecurityOpt).some((item) => /(seccomp|apparmor)[=:]unconfined/.test(String(item))),
    memoryLimit: typeof host.Memory === 'number' ? host.Memory > 0 : null,
    published: published.filter((port, index) => port.port > 0 && published.findIndex((other) => other.port === port.port && other.address === port.address) === index),
    plainSecrets: secretNames(env),
    writableRoot: typeof host.ReadonlyRootfs === 'boolean' ? !host.ReadonlyRootfs : null,
    gainsRights: !list(host.SecurityOpt).some((item) => /^no-new-privileges(?:[:=]true)?$/.test(String(item))),
    shares: [...(host.NetworkMode === 'host' ? ['host network'] : []), ...(host.IpcMode === 'host' ? ['host IPC'] : []), ...(host.UTSMode === 'host' ? ['host UTS'] : []), ...list(host.Devices).map((device) => text(raw(device).PathOnHost)).filter(Boolean)],
    token: null,
  };
}

export function podFacts(spec: unknown, name: string): RuntimeFacts[] {
  const pod = raw(spec);
  const base = raw(pod.securityContext);
  const account = { account: text(pod.serviceAccountName) || text(pod.serviceAccount) || 'default', mounted: pod.automountServiceAccountToken !== false };
  const paths = new Map(list(pod.volumes).map((volume) => raw(volume)).filter((volume) => volume.hostPath).map((volume) => [text(volume.name), text(raw(volume.hostPath).path)]));
  return list(pod.containers).map((entry) => {
    const container = raw(entry);
    const context = raw(container.securityContext);
    const user = context.runAsUser ?? base.runAsUser;
    const nonRoot = context.runAsNonRoot ?? base.runAsNonRoot;
    return {
      platform: 'kubernetes' as const,
      name: text(container.name) || name,
      image: text(container.image),
      user: typeof user === 'number' ? String(user) : nonRoot === true ? 'nonroot' : null,
      privileged: context.privileged === true,
      hostNetwork: pod.hostNetwork === true,
      hostPid: pod.hostPID === true || pod.hostIPC === true,
      hostPaths: list(container.volumeMounts).map((mount) => paths.get(text(raw(mount).name)) ?? '').filter(Boolean),
      capabilities: list(raw(context.capabilities).add).map(String),
      unconfined: raw(context.seccompProfile ?? base.seccompProfile).type === 'Unconfined',
      memoryLimit: Boolean(raw(raw(container.resources).limits).memory),
      published: list(container.ports).map((port) => raw(port)).filter((port) => typeof port.hostPort === 'number').map((port) => ({ port: Number(port.hostPort), inside: Number(port.containerPort) || 0, address: text(port.hostIP) || '0.0.0.0' })),
      plainSecrets: secretNames(list(container.env).map((item) => ({ name: text(raw(item).name), value: text(raw(item).value) }))),
      writableRoot: context.readOnlyRootFilesystem !== true,
      gainsRights: context.allowPrivilegeEscalation !== false,
      shares: [...(pod.hostNetwork === true ? ['host network'] : []), ...(pod.hostIPC === true ? ['host IPC'] : [])],
      token: account,
    };
  });
}

const DECIDED_THERE: Omit<RuntimeFacts, 'platform' | 'name' | 'image' | 'plainSecrets'> = { user: null, privileged: false, hostNetwork: false, hostPid: false, hostPaths: [], capabilities: [], unconfined: false, memoryLimit: null, published: [], writableRoot: null, gainsRights: null, shares: [], token: null };

/** A container on a platform that keeps it apart by itself: only its image and its settings are left to look at. */
export function managedFacts(platform: RuntimeFacts['platform'], name: string, image: string, settings: readonly { name: string; value: string }[]): RuntimeFacts {
  return { ...DECIDED_THERE, platform, name, image, plainSecrets: secretNames(settings) };
}

export function cloudRunFacts(service: unknown): RuntimeFacts[] {
  const template = raw(raw(service).template);
  const body = template.containers ? template : raw(template.template);
  return list(body.containers).map(raw).map((container) =>
    managedFacts('cloud_run', text(container.name), text(container.image), list(container.env).map(raw).map((item) => ({ name: text(item.name), value: text(item.value) }))),
  );
}

const DANGEROUS = new Set(['ALL', 'SYS_ADMIN', 'SYS_PTRACE', 'SYS_MODULE', 'NET_ADMIN', 'DAC_READ_SEARCH', 'SYS_RAWIO', 'BPF']);
const WHOLE_HOST = new Set(['/', '/etc', '/root', '/proc', '/sys', '/boot', '/var', '/var/lib/docker', '/var/lib/kubelet', '/dev']);
const SOCKET = /(^|\/)(docker|containerd|crio|podman)\.sock$/;

export function strongRights(facts: RuntimeFacts): { items: string[]; full: boolean; socket: boolean } {
  const items = [
    ...(facts.privileged ? ['privileged'] : []),
    ...facts.hostPaths.filter((path) => SOCKET.test(path) || WHOLE_HOST.has(path.replace(/(.)\/$/, '$1'))),
    ...facts.capabilities.filter((item) => DANGEROUS.has(item.toUpperCase())),
    ...(facts.hostPid ? ['host PID'] : []),
    ...(facts.unconfined ? ['unconfined'] : []),
  ];
  return { items, full: facts.privileged || facts.hostPaths.includes('/') || facts.capabilities.some((item) => /^(ALL|SYS_ADMIN)$/i.test(item)), socket: facts.hostPaths.some((path) => SOCKET.test(path)) };
}

export function looseTag(image: string): boolean {
  if (!image || /@sha256:/.test(image) || /^sha256:/.test(image)) return false;
  const last = image.slice(image.lastIndexOf('/') + 1);
  return !last.includes(':') || /:latest$/.test(last);
}

const EVERYWHERE = new Set(['0.0.0.0', '::', '']);
const STORE = new Set<ResourceKind>(['nats', 'redis', 'clickhouse', 'postgres']);
export const isStoreKind = (kind: ResourceKind): boolean => STORE.has(kind);

const MANAGED = new Set<RuntimeFacts['platform']>(['cloud_run', 'aws_lambda', 'azure_container_app', 'azure_app_service']);

export function runtimeOutcomes(kind: ResourceKind, facts: readonly RuntimeFacts[]): CheckOutcome[] {
  if (!facts.length) return [];
  const out: CheckOutcome[] = [];
  const managed = facts.every((item) => MANAGED.has(item.platform));
  const each = (item: RuntimeFacts, what: string) => (facts.length > 1 ? `${item.name}: ${what}` : what);

  if (managed) out.push(...['security.container.privileged', 'security.container.root', 'security.container.limits', 'security.container.ports', 'security.container.writable', 'security.container.privilege_gain', 'security.container.namespaces', 'security.kubernetes.token'].map((key) => skipped(key, 'platform')));
  else {
    const writable = facts.filter((item) => item.writableRoot === true);
    out.push(writable.length ? failed('security.container.writable', 'INFO', { items: listed(writable.map((item) => item.name)), count: writable.length }) : passed('security.container.writable'));

    const gaining = facts.filter((item) => item.gainsRights === true);
    if (facts.every((item) => item.gainsRights === null)) out.push(skipped('security.container.privilege_gain', 'platform'));
    else out.push(gaining.length ? failed('security.container.privilege_gain', 'INFO', { items: listed(gaining.map((item) => item.name)), count: gaining.length }) : passed('security.container.privilege_gain'));

    const sharing = facts.filter((item) => item.shares.length);
    out.push(sharing.length ? failed('security.container.namespaces', kind === 'proxy' && sharing.every((item) => item.shares.every((share) => share === 'host network')) ? 'INFO' : 'WARN', { items: listed(sharing.map((item) => each(item, item.shares.join(', ')))), count: sharing.length }, { containers: sharing.map((item) => ({ name: item.name, shares: item.shares })) }) : passed('security.container.namespaces'));

    const pods = facts.flatMap((item) => (item.token ? [item.token] : []));
    if (!pods.length) out.push(skipped('security.kubernetes.token', 'notApplicable'));
    else out.push(pods[0].mounted && pods[0].account === 'default' ? failed('security.kubernetes.token', 'INFO', { account: pods[0].account }, pods[0]) : passed('security.kubernetes.token', pods[0]));

    const strong = facts.map((item) => ({ item, ...strongRights(item) })).filter((entry) => entry.items.length);
    out.push(strong.length ? failed('security.container.privileged', strong.some((entry) => entry.full || (entry.socket && kind !== 'proxy')) ? 'CRIT' : 'WARN', { items: listed(strong.map((entry) => each(entry.item, entry.items.join(', ')))) }, { containers: strong.map((entry) => ({ name: entry.item.name, rights: entry.items })) }) : passed('security.container.privileged'));

    const root = facts.filter((item) => item.user !== null && /^(|0|root|0:0|root:root)$/.test(item.user));
    const unknown = facts.filter((item) => item.user === null);
    if (kind === 'proxy') out.push(skipped('security.container.root', 'proxy'));
    else out.push(root.length ? failed('security.container.root', 'INFO', { items: listed(root.map((item) => item.name)), count: root.length }, { containers: root.map((item) => item.name) }) : unknown.length === facts.length ? skipped('security.container.root', 'imageDecides') : passed('security.container.root'));

    const unlimited = facts.filter((item) => item.memoryLimit === false);
    out.push(unlimited.length ? failed('security.container.limits', 'INFO', { items: listed(unlimited.map((item) => item.name)), count: unlimited.length }) : passed('security.container.limits'));

    const open = facts.flatMap((item) => (item.hostNetwork ? [{ item, what: 'host network' }] : [...new Set(item.published.filter((port) => EVERYWHERE.has(port.address)).map((port) => String(port.port)))].map((what) => ({ item, what }))));
    const expected = kind === 'proxy' ? open.filter((entry) => !/^(80|443|8080|8443)$/.test(entry.what)) : open;
    out.push(
      expected.length
        ? failed('security.container.ports', STORE.has(kind) ? 'WARN' : 'INFO', { items: listed(expected.map((entry) => each(entry.item, entry.what))), count: expected.length }, { ports: expected.map((entry) => ({ container: entry.item.name, port: entry.what })) })
        : passed('security.container.ports', { published: facts.flatMap((item) => item.published) }),
    );
  }

  const secrets = facts.flatMap((item) => item.plainSecrets);
  out.push(secrets.length ? failed('security.container.env', facts.some((item) => item.platform !== 'docker') ? 'WARN' : 'INFO', { items: listed(secrets), count: new Set(secrets).size }, { names: [...new Set(secrets)].slice(0, 50) }) : passed('security.container.env'));

  const loose = facts.filter((item) => looseTag(item.image));
  if (facts.every((item) => !item.image)) out.push(skipped('security.container.image', 'notApplicable'));
  else out.push(loose.length ? failed('security.container.image', 'INFO', { items: listed(loose.map((item) => item.image)), count: loose.length }, { images: loose.map((item) => item.image) }) : passed('security.container.image', { images: [...new Set(facts.map((item) => item.image))].slice(0, 20) }));
  return out;
}

export interface NetworkPolicyFacts {
  name: string;
  labels: Record<string, string>;
  anyPod: boolean;
}

export function networkPolicies(list: unknown): NetworkPolicyFacts[] {
  const items = (list as { items?: unknown[] } | null)?.items ?? [];
  return items.map((item) => {
    const selector = raw(raw(raw(item).spec).podSelector);
    const labels = raw(selector.matchLabels) as Record<string, string>;
    return { name: text(raw(raw(item).metadata).name), labels, anyPod: !Object.keys(labels).length && !Array.isArray(selector.matchExpressions) };
  });
}

export function networkPolicyOutcome(policies: readonly NetworkPolicyFacts[] | null, labels: Readonly<Record<string, string>>, namespace: string): CheckOutcome {
  const key = 'security.kubernetes.network';
  if (policies === null) return skipped(key, 'privilege');
  const covering = policies.filter((policy) => policy.anyPod || (Object.keys(policy.labels).length > 0 && Object.entries(policy.labels).every(([name, value]) => labels[name] === value)));
  return covering.length ? passed(key, { policies: covering.map((policy) => policy.name) }) : failed(key, 'INFO', { namespace, count: policies.length }, { namespace, policies: policies.map((policy) => policy.name) });
}

export interface InstanceFacts {
  name: string;
  outside: string[];
  serialPort: boolean;
  osLogin: boolean | null;
  projectKeys: boolean;
  secureBoot: boolean | null;
  account: string;
  broadScope: boolean;
}

export function instanceFacts(instance: unknown): InstanceFacts {
  const value = raw(instance);
  const metadata = new Map(list(raw(value.metadata).items).map((item) => [text(raw(item).key).toLowerCase(), text(raw(item).value).toLowerCase()]));
  const flag = (key: string) => metadata.get(key) === 'true' || metadata.get(key) === '1';
  const account = raw(list(value.serviceAccounts)[0]);
  const shielded = raw(value.shieldedInstanceConfig);
  return {
    name: text(value.name),
    outside: list(value.networkInterfaces).flatMap((entry) => list(raw(entry).accessConfigs).map((config) => text(raw(config).natIP))).filter(Boolean),
    serialPort: flag('serial-port-enable'),
    osLogin: metadata.has('enable-oslogin') ? flag('enable-oslogin') : null,
    projectKeys: !flag('block-project-ssh-keys'),
    secureBoot: typeof shielded.enableSecureBoot === 'boolean' ? shielded.enableSecureBoot : null,
    account: text(account.email),
    broadScope: list(account.scopes).some((scope) => /\/cloud-platform$/.test(String(scope))),
  };
}

export const DEFAULT_ACCOUNT = /-compute@developer\.gserviceaccount\.com$|@appspot\.gserviceaccount\.com$/;

export function instanceOutcomes(kind: ResourceKind, facts: InstanceFacts): CheckOutcome[] {
  const items = [...(facts.serialPort ? ['serial-port-enable'] : []), ...(facts.osLogin === false ? ['enable-oslogin=false'] : []), ...(STORE.has(kind) && facts.outside.length ? [`external IP ${facts.outside.join(', ')}`] : []), ...(facts.secureBoot === false ? ['secure boot off'] : [])];
  const serious = facts.serialPort || (STORE.has(kind) && facts.outside.length > 0);
  return [
    items.length ? failed('security.instance.settings', serious ? 'WARN' : 'INFO', { name: facts.name, items: items.join(', ') }, { ...facts }) : passed('security.instance.settings', { name: facts.name }),
    identityOutcome(facts.account, facts.broadScope),
  ];
}

export function identityOutcome(account: string, broad: boolean, fallback = false): CheckOutcome {
  const key = 'security.run.identity';
  if (!account) return fallback && broad ? failed(key, 'WARN', { account: 'msg:scan.defaultAccount' }, { account: 'default' }) : passed(key, { account: '' });
  return DEFAULT_ACCOUNT.test(account) && broad ? failed(key, 'WARN', { account }, { account }) : passed(key, { account });
}
