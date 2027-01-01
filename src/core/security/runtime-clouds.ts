import type { EcsService, EcsTaskDefinition } from '../aws/ecs';
import { onFargate } from '../aws/ecs';
import { ec2Name } from '../aws/ec2';
import type { LambdaFunction } from '../aws/lambda';
import { arnName } from '../aws/places';
import type { XmlElement } from '../aws/xml';
import { xmlText } from '../aws/xml';
import type { SiteConfig, WebSite } from '../azure/app-service';
import { siteImage } from '../azure/app-service';
import type { AppTemplate, ContainerApp } from '../azure/container-apps';
import type { AzureVm } from '../azure/vm';
import { settingSource } from '../environments/clouds';
import type { ResourceKind } from '../resources/kinds';
import type { CheckOutcome } from './checks';
import { failed, passed, skipped } from './checks';
import type { RuntimeFacts } from './runtime';
import { isStoreKind, managedFacts } from './runtime';

type Raw = Record<string, unknown>;
const raw = (value: unknown): Raw => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Raw) : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const pairs = (values: Record<string, string> | undefined) => Object.entries(values ?? {}).map(([name, value]) => ({ name, value }));

export function ecsFacts(definition: EcsTaskDefinition, service?: EcsService): RuntimeFacts[] {
  const fargate = onFargate(definition, service);
  const hostNetwork = definition.networkMode === 'host';
  const onHostPorts = !fargate && (definition.networkMode === undefined || definition.networkMode === 'bridge');
  const volumes = new Map(list(definition.volumes).map((volume) => [text(raw(volume).name), text(raw(raw(volume).host).sourcePath)]));
  return (definition.containerDefinitions ?? []).map((container) => {
    const options = list(container.dockerSecurityOptions).map(String);
    return {
      platform: 'aws_ecs' as const,
      name: container.name ?? '',
      image: container.image ?? '',
      user: container.user ?? null,
      privileged: container.privileged === true,
      hostNetwork,
      hostPid: definition.pidMode === 'host',
      hostPaths: list(container.mountPoints).map((mount) => volumes.get(text(raw(mount).sourceVolume)) ?? '').filter(Boolean),
      capabilities: list(raw(raw(container.linuxParameters).capabilities).add).map(String),
      unconfined: options.some((option) => /unconfined/.test(option)),
      memoryLimit: Boolean(container.memory ?? definition.memory),
      published: onHostPorts ? (container.portMappings ?? []).flatMap(({ containerPort = 0, hostPort = 0 }) => (hostPort ? [{ port: hostPort, inside: containerPort, address: '0.0.0.0' }] : [])) : [],
      plainSecrets: managedFacts('aws_ecs', '', '', (container.environment ?? []).map(({ name = '', value = '' }) => ({ name, value }))).plainSecrets,
      writableRoot: container.readonlyRootFilesystem !== true,
      gainsRights: fargate ? null : !options.includes('no-new-privileges'),
      shares: [...(hostNetwork ? ['host network'] : []), ...(definition.ipcMode === 'host' ? ['host IPC'] : [])],
      token: null,
    };
  });
}

/** AWS keeps the digest an image had when the function was updated, so a moving tag does not move here. */
export function lambdaFacts({ Configuration = {}, Code = {} }: LambdaFunction): RuntimeFacts[] {
  return [managedFacts('aws_lambda', Configuration.FunctionName ?? '', Code.ResolvedImageUri ?? Code.ImageUri ?? '', pairs(Configuration.Environment?.Variables))];
}

export function appFacts(template: AppTemplate | undefined): RuntimeFacts[] {
  return [...(template?.initContainers ?? []), ...(template?.containers ?? [])].map(({ name = '', image = '', env = [] }) => managedFacts('azure_container_app', name, image, env.flatMap((item) => (item.secretRef ? [] : [{ name: item.name, value: item.value ?? '' }]))));
}

export function siteFacts(site: WebSite, config: SiteConfig | undefined, settings: Record<string, string>): RuntimeFacts[] {
  const container = /^docker\|/i.test(config?.linuxFxVersion || config?.windowsFxVersion || '');
  return [managedFacts('azure_app_service', site.name ?? '', container ? (siteImage(site, config) ?? '') : '', pairs(settings).filter(({ value }) => !settingSource(value)))];
}

interface MachineFacts {
  name: string;
  /** Public addresses of the machine. */
  outside: string[];
  weak: string[];
  serious: boolean;
  evidence: Raw;
}

export function machineOutcome(kind: ResourceKind, facts: MachineFacts): CheckOutcome {
  const key = 'security.instance.settings';
  const reachable = isStoreKind(kind) && facts.outside.length > 0;
  const items = [...facts.weak, ...(reachable ? [`public IP ${facts.outside.join(', ')}`] : [])];
  const evidence = { name: facts.name, outside: facts.outside, ...facts.evidence };
  return items.length ? failed(key, facts.serious || reachable ? 'WARN' : 'INFO', { name: facts.name, items: items.join(', ') }, evidence) : passed(key, evidence);
}

export function ec2Facts(instance: XmlElement): MachineFacts {
  const old = xmlText(instance, 'metadataOptions', 'httpTokens') === 'optional' && xmlText(instance, 'metadataOptions', 'httpEndpoint') !== 'disabled';
  const id = xmlText(instance, 'instanceId');
  const address = xmlText(instance, 'ipAddress');
  return {
    name: ec2Name(instance) || id,
    outside: address ? [address] : [],
    weak: old ? ['IMDSv1 (HttpTokens=optional)'] : [],
    serious: old && instanceProfile(instance) !== '',
    evidence: { cloud: 'aws', id, oldMetadata: old },
  };
}

export function instanceProfile(instance: XmlElement): string {
  return arnName(xmlText(instance, 'iamInstanceProfile', 'arn'));
}

export function vmFacts(vm: AzureVm, outside: string): MachineFacts {
  const passwords = vm.properties?.osProfile?.linuxConfiguration?.disablePasswordAuthentication === false;
  const unchecked = vm.properties?.securityProfile?.uefiSettings?.secureBootEnabled === false;
  return {
    name: vm.name ?? '',
    outside: outside ? [outside] : [],
    weak: [...(passwords ? ['disablePasswordAuthentication=false'] : []), ...(unchecked ? ['secureBootEnabled=false'] : [])],
    serious: passwords && outside !== '',
    evidence: { cloud: 'azure', id: vm.id ?? '', passwords, secureBoot: !unchecked },
  };
}

const STRONG_POLICIES = new Set(['AdministratorAccess', 'PowerUserAccess', 'IAMFullAccess']);

export function strongPolicies(arns: readonly string[]): string[] {
  return arns.filter((arn) => /:iam::aws:policy\//.test(arn)).map(arnName).filter((name) => STRONG_POLICIES.has(name));
}

/** Whether what runs here acts under a name with far more rights than one program needs; `strong` is null when nobody may look. */
export function roleOutcome(account: string, strong: readonly string[] | null, principal?: string): CheckOutcome {
  const key = 'security.run.identity';
  if (!account) return passed(key, { account: '' });
  if (strong === null) return skipped(key, 'privilege');
  return strong.length ? failed(key, 'WARN', { account: `${account} (${strong.join(', ')})` }, { account, roles: [...strong], ...(principal ? { principal } : {}) }) : passed(key, { account });
}

export interface AzureIdentity {
  id: string;
  name: string;
}

export function azureIdentities(resource: unknown): AzureIdentity[] {
  const { identity, name } = raw(resource);
  const own = text(raw(identity).principalId);
  const others = Object.entries(raw(raw(identity).userAssignedIdentities)).map(([id, value]) => ({ id: text(raw(value).principalId), name: id.split('/').pop() ?? id }));
  return [...(own ? [{ id: own, name: text(name) }] : []), ...others].filter((item) => item.id);
}

/** A rule that lets somebody in keeps everybody else out. */
export function appOpenToAll(app: ContainerApp): boolean {
  const ingress = app.properties?.configuration?.ingress;
  return ingress?.external === true && !(ingress.ipSecurityRestrictions ?? []).some((rule) => rule.action === 'Allow');
}

export function siteOpenToAll(config: SiteConfig | undefined): boolean {
  const rules = list(config?.ipSecurityRestrictions).map(raw);
  return config?.publicNetworkAccess !== 'Disabled' && config?.ipSecurityRestrictionsDefaultAction !== 'Deny' && !rules.some((rule) => rule.action === 'Allow' && rule.ipAddress !== 'Any');
}
