import type { AzureCloud } from '@/core/azure/places';
import { AZURE_API } from '@/core/azure/places';
import type { AzureFace, NetworkGroup } from '@/core/cloudsec/azure';
import type { AzureAddressFact, ExposureLinks, NetworkFacts } from '@/core/cloudsec/exposure';
import { awsNetwork, azureNetwork, exposureLinks } from '@/core/cloudsec/exposure';
import type { DeclaredPort, Exposure } from '@/core/security/ports';
import { exposuresOf } from '@/core/security/ports';
import { awsIdentity } from '@/services/aws/client';
import { ec2Instances } from '@/services/aws/ec2';
import { azureAccess } from '@/services/azure/auth';
import { azurePages } from '@/services/azure/client';
import type { CloudAccount } from '@/services/cloud/accounts';
import { queryList } from '@/services/cloud/inventory';
import { listFirewalls, listInstances } from '@/services/gcp/security';

const PAGE = { MaxResults: 1_000 };

async function awsFacts(credentialId: string | null, region: string): Promise<NetworkFacts & { account: string }> {
  const place = { credentialId, region };
  const [{ account }, groups, rules, faces, machines] = await Promise.all([
    awsIdentity(place),
    queryList(place, 'ec2', 'DescribeSecurityGroups', 'securityGroupInfo', PAGE),
    queryList(place, 'ec2', 'DescribeSecurityGroupRules', 'securityGroupRuleSet', PAGE),
    queryList(place, 'ec2', 'DescribeNetworkInterfaces', 'networkInterfaceSet', PAGE),
    ec2Instances(place).catch(() => []),
  ]);
  return { ...awsNetwork(region, { groups, rules, faces, machines }), account: `${account} · ${region}` };
}

async function azureFacts(credentialId: string | null, subscription: string): Promise<NetworkFacts> {
  const list = <T,>(type: string) => azurePages<T>(credentialId, `/subscriptions/${encodeURIComponent(subscription)}/providers/Microsoft.Network/${type}`, { version: AZURE_API.network });
  const [groups, faces, addresses] = await Promise.all([list<NetworkGroup>('networkSecurityGroups'), list<AzureFace>('networkInterfaces'), list<AzureAddressFact>('publicIPAddresses')]);
  return azureNetwork(groups, faces, addresses);
}

type LinkedExposure = Exposure & { links: ExposureLinks };
const linked = (found: readonly Exposure[], portal?: AzureCloud): LinkedExposure[] => found.map((item) => ({ ...item, links: exposureLinks(item, portal) }));

/** The machines of one account that the internet reaches on a port of a console or a database. */
export async function accountExposures({ cloud, credentialId, place }: CloudAccount, declared: Map<string, DeclaredPort[]>): Promise<LinkedExposure[]> {
  if (cloud === 'aws') {
    const { account, firewalls, instances } = await awsFacts(credentialId, place);
    return linked(exposuresOf(account, firewalls, instances, declared, cloud));
  }
  if (cloud === 'azure') {
    const [{ cloud: portal }, { firewalls, instances }] = await Promise.all([azureAccess(credentialId), azureFacts(credentialId, place)]);
    return linked(exposuresOf(place, firewalls, instances, declared, cloud), portal);
  }
  const [firewalls, instances] = await Promise.all([listFirewalls(credentialId, place), listInstances(credentialId, place)]);
  return linked(exposuresOf(place, firewalls, instances, declared));
}
