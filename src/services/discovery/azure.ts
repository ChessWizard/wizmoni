import type { WebSite } from '@/core/azure/app-service';
import { siteUrl } from '@/core/azure/app-service';
import type { AppJob, AppTemplate, ContainerApp } from '@/core/azure/container-apps';
import type { AzureKind } from '@/core/azure/places';
import { AZURE_API, AZURE_TYPES, readAzureId } from '@/core/azure/places';
import type { FlexibleServer } from '@/core/azure/postgres';
import type { AzureCache, ManagedCache } from '@/core/azure/redis';
import type { FoundTarget, FoundThing, Seen } from '@/core/discovery/model';
import { serverAddress, thingOf } from '@/core/discovery/model';
import type { AzureMachineEntry } from '@/core/costs/idle-clouds';
import { azurePages } from '@/services/azure/client';
import type { Look, LookPart } from './look';
import { lookAt } from './look';

type AzureType = Extract<FoundTarget, { group: string }>['type'];
type Listed<T> = T & { id?: string; location?: string };

const containersOf = (template: AppTemplate | undefined) => ({
  image: template?.containers?.[0]?.image,
  env: template?.containers?.flatMap((container) => container.env?.flatMap((entry) => entry.name ?? []) ?? []) ?? [],
});

/** The apps, jobs, machines, databases and caches of one subscription. */
export function lookInAzure(credentialId: string, subscription: string): Promise<Look> {
  const part = <T,>(name: string, kind: AzureKind, version: string, type: AzureType, seenOf: (item: Listed<T>) => Omit<Seen, 'place'>, query?: Record<string, string>): LookPart => ({
    part: name,
    read: async () => {
      const list = await azurePages<Listed<T>>(credentialId, `/subscriptions/${encodeURIComponent(subscription)}/providers/${AZURE_TYPES[kind]}`, { version, query });
      return list.flatMap((item): FoundThing[] => {
        const place = readAzureId(item.id ?? '');
        return place ? [thingOf({ type, subscription: place.subscription, group: place.group, name: place.name } as FoundTarget, { place: [place.group, item.location].filter(Boolean).join(' · '), ...seenOf(item) })] : [];
      });
    },
  });
  return lookAt([
    part<ContainerApp>('Container Apps', 'containerApp', AZURE_API.app, 'azure_container_app', ({ properties }) => {
      const ingress = properties?.configuration?.ingress;
      return { ...containersOf(properties?.template), ports: ingress?.targetPort ? [ingress.targetPort] : [], served: Boolean(ingress), up: properties?.runningStatus ? properties.runningStatus === 'Running' : null, url: ingress?.external && ingress.fqdn ? `https://${ingress.fqdn}/` : null };
    }),
    part<AppJob>('Container Apps jobs', 'containerJob', AZURE_API.app, 'azure_container_job', ({ properties }) => containersOf(properties?.template)),
    part<WebSite>('App Service', 'appService', AZURE_API.web, 'azure_app_service', (site) => ({ served: true, detail: site.kind ?? '', up: site.properties?.state ? site.properties.state === 'Running' : null, url: siteUrl(site) })),
    part<AzureMachineEntry>('Virtual machines', 'vm', AZURE_API.compute, 'azure_vm', ({ properties }) => ({ detail: properties?.hardwareProfile?.vmSize ?? '' })),
    part<FlexibleServer>('PostgreSQL', 'postgres', AZURE_API.postgres, 'azure_postgres', (server) => ({
      type: 'postgres',
      detail: [`PostgreSQL ${server.properties?.version ?? ''}`.trim(), server.sku?.name].filter(Boolean).join(' · '),
      up: server.properties?.state ? server.properties.state === 'Ready' : null,
      address: server.properties?.fullyQualifiedDomainName ? serverAddress('postgres', server.properties.fullyQualifiedDomainName, 5432) : null,
    })),
    part<AzureCache>('Azure Cache for Redis', 'redis', AZURE_API.redis, 'azure_redis', ({ properties }) => ({ type: 'redis', detail: [`Redis ${properties?.redisVersion ?? ''}`.trim(), [properties?.sku?.name, `${properties?.sku?.family ?? ''}${properties?.sku?.capacity ?? ''}`].filter(Boolean).join(' ')].filter(Boolean).join(' · '), up: properties?.provisioningState === 'Succeeded' })),
    part<ManagedCache>('Azure Managed Redis', 'managedRedis', AZURE_API.managedRedis, 'azure_redis', ({ sku, properties }) => ({ type: 'redis', detail: [`Redis ${properties?.redisVersion ?? ''}`.trim(), sku?.name].filter(Boolean).join(' · '), up: properties?.resourceState ? properties.resourceState === 'Running' : null })),
  ]);
}
