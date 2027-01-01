import type { XmlElement } from '../aws/xml';
import { xmlList, xmlText } from '../aws/xml';
import { awsConsole } from '../aws/places';
import type { AzureCloud } from '../azure/places';
import { azurePortal } from '../azure/places';
import type { ExposedInstance, Exposure, GceFirewall, PortRange } from '../security/ports';
import { isWorldRange } from '../security/ports';
import type { AzureFace, NetworkGroup } from './azure';
import { openRules } from './azure';

/** Firewall rules and machines of another cloud, in the shape the port check knows from Google Cloud. */
export interface NetworkFacts {
  firewalls: GceFirewall[];
  instances: ExposedInstance[];
}

const lastOf = (id: string | undefined): string => (id ?? '').split('/').pop() ?? '';
const ports = (ranges: readonly PortRange[]): string[] => ranges.map(({ from, to }) => `${from}-${to}`);

export const awsMachineKey = (region: string, instance: string): string => `aws/${region}/${instance}`;

export function awsNetwork(region: string, facts: { groups: readonly XmlElement[]; rules: readonly XmlElement[]; faces: readonly XmlElement[]; machines: readonly XmlElement[] }): NetworkFacts {
  const groups = new Map(facts.groups.map((group) => [xmlText(group, 'groupId'), group]));
  const names = new Map(facts.machines.map((machine) => [xmlText(machine, 'instanceId'), xmlText(xmlList(machine, 'tagSet').find((tag) => xmlText(tag, 'key') === 'Name'), 'value')]));
  const open = new Map<string, { sources: Set<string>; ids: string[]; all: boolean; tcp: PortRange[] }>();
  for (const rule of facts.rules) {
    const source = xmlText(rule, 'cidrIpv4') || xmlText(rule, 'cidrIpv6');
    const protocol = xmlText(rule, 'ipProtocol');
    if (xmlText(rule, 'isEgress') === 'true' || !isWorldRange(source) || !/^(?:-1|tcp|6)$/.test(protocol)) continue;
    const id = xmlText(rule, 'groupId');
    const known = open.get(id) ?? { sources: new Set<string>(), ids: [], all: false, tcp: [] };
    known.sources.add(source);
    known.ids.push(xmlText(rule, 'securityGroupRuleId'));
    if (protocol === '-1') known.all = true;
    else known.tcp.push({ from: Number(xmlText(rule, 'fromPort')), to: Number(xmlText(rule, 'toPort')) });
    open.set(id, known);
  }
  return {
    firewalls: [...open].map(([id, { sources, ids, all, tcp }]) => {
      const name = xmlText(groups.get(id), 'groupName');
      return { name: name ? `${name} (${id})` : id, reference: `${id},${ids.join(',')}`, network: xmlText(groups.get(id), 'vpcId'), sourceRanges: [...sources], targetTags: [id], allowed: [...(all ? [{ IPProtocol: 'all' }] : []), ...(tcp.length ? [{ IPProtocol: 'tcp', ports: ports(tcp) }] : [])] };
    }),
    instances: facts.faces.flatMap((face): ExposedInstance[] => {
      const address = xmlText(face, 'association', 'publicIp');
      if (!address) return [];
      const machine = xmlText(face, 'attachment', 'instanceId');
      const name = names.get(machine);
      return [
        {
          id: machine || undefined,
          name: machine ? (name ? `${name} (${machine})` : machine) : xmlText(face, 'description') || xmlText(face, 'networkInterfaceId'),
          zone: xmlText(face, 'availabilityZone'),
          status: machine ? 'RUNNING' : '',
          declaredAs: machine ? awsMachineKey(region, machine) : undefined,
          tags: { items: xmlList(face, 'groupSet').map((group) => xmlText(group, 'groupId')) },
          networkInterfaces: [{ network: xmlText(face, 'vpcId'), accessConfigs: [{ natIP: address }] }],
        },
      ];
    }),
  };
}

export interface AzureAddressFact {
  id?: string;
  properties?: { ipAddress?: string };
}

type Face = AzureFace & { name?: string; location?: string; properties?: AzureFace['properties'] & { virtualMachine?: { id?: string } } };
const same = (a: string | undefined, b: string | undefined): boolean => Boolean(a) && a?.toLowerCase() === b?.toLowerCase();

function shared(ranges: readonly PortRange[], other: readonly PortRange[]): PortRange[] {
  return ranges.flatMap((range) => other.flatMap((item) => (range.from <= item.to && item.from <= range.to ? [{ from: Math.max(range.from, item.from), to: Math.min(range.to, item.to) }] : [])));
}

/** Azure asks the group of the subnet and that of the network card, so only what both let through counts as open. */
export function azureNetwork(groups: readonly NetworkGroup[], faces: readonly Face[], addresses: readonly AzureAddressFact[]): NetworkFacts {
  const addressOf = new Map(addresses.map((item) => [(item.id ?? '').toLowerCase(), item.properties?.ipAddress ?? '']));
  const out: NetworkFacts = { firewalls: [], instances: [] };
  for (const face of faces) {
    const settings = face.properties?.ipConfigurations ?? [];
    const outside = settings.map((item) => item.properties?.publicIPAddress?.id).filter(Boolean).map((id) => addressOf.get(String(id).toLowerCase()) || lastOf(id));
    const subnets = settings.map((item) => item.properties?.subnet?.id);
    const around = groups.filter((group) => same(group.id, face.properties?.networkSecurityGroup?.id) || (group.properties?.subnets ?? []).some((subnet) => subnets.some((id) => same(id, subnet.id))));
    const [first, ...others] = around;
    if (!outside.length || !first || !face.id) continue;
    const tag = face.id.toLowerCase();
    const machine = face.properties?.virtualMachine?.id;
    for (const { rule, ports: open } of openRules(first)) {
      const through = others.reduce((ranges, group) => shared(ranges, openRules(group).flatMap((item) => item.ports)), open);
      if (through.length) out.firewalls.push({ name: `${first.name ?? ''}/${rule.name ?? ''}`, reference: rule.id, network: first.name, sourceRanges: ['0.0.0.0/0'], targetTags: [tag], allowed: [{ IPProtocol: 'tcp', ports: ports(through) }] });
    }
    out.instances.push({ id: machine, name: lastOf(machine) || (face.name ?? lastOf(face.id)), zone: face.location, status: machine ? 'RUNNING' : '', declaredAs: machine?.toLowerCase(), tags: { items: [tag] }, networkInterfaces: [{ network: first.name, accessConfigs: outside.map((natIP) => ({ natIP })) }] });
  }
  return out;
}

export interface ExposureLinks {
  rule: string | null;
  machine: string | null;
}

/** Where the console of the cloud shows the rule that lets the internet in and the machine behind it. */
export function exposureLinks({ cloud, project, zone, instance, machine, rule, reference }: Pick<Exposure, 'project' | 'zone' | 'instance' | 'rule'> & Partial<Pick<Exposure, 'cloud' | 'machine' | 'reference'>>, portal: AzureCloud = 'public'): ExposureLinks {
  const part = encodeURIComponent;
  if (cloud === 'aws') {
    const region = project.split(' · ')[1] ?? '';
    const home = (path: string) => (region ? awsConsole(region, `ec2/home?region=${region}#${path}`) : null);
    return { rule: home(`SecurityGroup:groupId=${part((reference ?? '').split(',')[0])}`), machine: machine ? home(`InstanceDetails:instanceId=${part(machine)}`) : null };
  }
  if (cloud === 'azure') {
    const group = (reference ?? '').replace(/\/securityRules\/.*$/i, '');
    return { rule: group ? azurePortal(portal, group) : null, machine: machine ? azurePortal(portal, machine) : null };
  }
  const google = 'https://console.cloud.google.com';
  return { rule: `${google}/networking/firewalls/details/${part(rule)}?project=${part(project)}`, machine: zone ? `${google}/compute/instancesDetail/zones/${part(zone)}/instances/${part(instance)}?project=${part(project)}` : null };
}
