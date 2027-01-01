import type { XmlElement } from '@/core/aws/xml';
import { xmlList, xmlText } from '@/core/aws/xml';
import { AZURE_API } from '@/core/azure/places';
import type { AwsIdleInput, AzureAddress, AzureDisk, AzureIdleInput, AzureMachineEntry } from '@/core/costs/idle-clouds';
import type { AwsPlace, AwsQueryService } from '@/services/aws/client';
import { awsIdentity, awsPages, awsQuery } from '@/services/aws/client';
import { ec2Instances } from '@/services/aws/ec2';
import { azureAccess } from '@/services/azure/auth';
import { azurePages } from '@/services/azure/client';

const VOLUMES = 500;

export function queryList(place: AwsPlace, service: AwsQueryService, action: string, set: string, input: Record<string, string | number> = {}): Promise<XmlElement[]> {
  return awsPages(
    (NextToken) => awsQuery(place, service, action, { ...input, NextToken }),
    (page) => xmlList(page, set),
    (page) => xmlText(page, 'nextToken'),
  );
}

export async function awsInventory(place: AwsPlace): Promise<AwsIdleInput> {
  const [{ account }, volumes, addresses, instances] = await Promise.all([
    awsIdentity(place),
    queryList(place, 'ec2', 'DescribeVolumes', 'volumeSet', { MaxResults: VOLUMES }),
    awsQuery(place, 'ec2', 'DescribeAddresses').then((page) => xmlList(page, 'addressesSet')),
    ec2Instances(place),
  ]);
  return { account, region: place.region, volumes, addresses, instances };
}

export async function azureInventory(credentialId: string | null, subscription: string): Promise<AzureIdleInput> {
  const { cloud } = await azureAccess(credentialId);
  const list = <T,>(provider: string, version: string, query?: Record<string, string>) => azurePages<T>(credentialId, `/subscriptions/${subscription}/providers/${provider}`, { version, query });
  const [disks, addresses, machines, states] = await Promise.all([
    list<AzureDisk>('Microsoft.Compute/disks', AZURE_API.disk),
    list<AzureAddress>('Microsoft.Network/publicIPAddresses', AZURE_API.network),
    list<AzureMachineEntry>('Microsoft.Compute/virtualMachines', AZURE_API.compute),
    list<AzureMachineEntry>('Microsoft.Compute/virtualMachines', AZURE_API.compute, { statusOnly: 'true' }),
  ]);
  return { cloud, account: subscription, disks, addresses, machines, states };
}
