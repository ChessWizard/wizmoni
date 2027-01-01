import type { AzureTarget } from '@/core/azure/places';
import { AZURE_API, azureId } from '@/core/azure/places';
import type { AzureVm, VmSize } from '@/core/azure/vm';
import { azureMachine } from '@/core/azure/vm';
import type { VirtualMachine } from '@/core/machines/virtual';
import { cachedFor } from '@/services/platforms/cached';
import { azureCall, azurePages, azureResource } from './client';
import { AZURE_METRICS_TTL_MS, azureLatest } from './metrics';

const DAY_MS = 24 * 60 * 60_000;
const version = AZURE_API.compute;

export const azureVm = (credentialId: string | null, target: AzureTarget): Promise<AzureVm> => azureResource<AzureVm>(credentialId, 'vm', target, { version, query: { $expand: 'instanceView' } });

/** Cores and memory by the name of a size, which databases of Azure are named with too. */
export async function vmSize(credentialId: string | null, subscription: string, location: string, name: string): Promise<VmSize | null> {
  const place = location.toLowerCase().replace(/\s+/g, '');
  const sizes = await cachedFor(`azure:sizes:${subscription}:${place}`, DAY_MS, () => azurePages<VmSize>(credentialId, `/subscriptions/${subscription}/providers/Microsoft.Compute/locations/${encodeURIComponent(place)}/vmSizes`, { version }));
  return sizes.find((item) => item.name?.toLowerCase() === name.toLowerCase()) ?? null;
}

interface NetworkInterface {
  properties?: { ipConfigurations?: { properties?: { primary?: boolean; privateIPAddress?: string; publicIPAddress?: { properties?: { ipAddress?: string } } } }[]; networkSecurityGroup?: { id?: string } };
}

export function networkInterface(credentialId: string | null, id: string): Promise<NetworkInterface> {
  return azureCall<NetworkInterface>(credentialId, id, { version: AZURE_API.network, query: { $expand: 'ipConfigurations/publicIPAddress' } });
}

async function addressesOf(credentialId: string | null, vm: AzureVm): Promise<{ inside: string; outside: string }> {
  const all = vm.properties?.networkProfile?.networkInterfaces ?? [];
  const id = (all.find((item) => item.properties?.primary) ?? all[0])?.id;
  if (!id) return { inside: '', outside: '' };
  const configurations = (await networkInterface(credentialId, id)).properties?.ipConfigurations ?? [];
  const main = configurations.find((item) => item.properties?.primary) ?? configurations[0];
  return { inside: main?.properties?.privateIPAddress ?? '', outside: main?.properties?.publicIPAddress?.properties?.ipAddress ?? '' };
}

export async function azureMachineOf(credentialId: string | null, target: AzureTarget): Promise<VirtualMachine> {
  const id = azureId('vm', target);
  const vm = await azureVm(credentialId, target);
  const [size, addresses, usage] = await Promise.all([
    vm.location && vm.properties?.hardwareProfile?.vmSize ? vmSize(credentialId, target.subscription, vm.location, vm.properties.hardwareProfile.vmSize).catch(() => null) : null,
    cachedFor(`azure:address:${credentialId}:${id}`, 60 * 60_000, () => addressesOf(credentialId, vm)).catch(() => ({ inside: '', outside: '' })),
    cachedFor(`azure:usage:${credentialId}:${id}`, AZURE_METRICS_TTL_MS, async () => {
      const found = await azureLatest(credentialId, id, { cpu: { name: 'Percentage CPU', stat: 'average' }, available: { name: 'Available Memory Bytes', stat: 'average' } });
      return { cpu: found.cpu === null ? null : found.cpu / 100, available: found.available };
    }).catch(() => null),
  ]);
  return azureMachine({ vm, size, addresses, usage });
}
