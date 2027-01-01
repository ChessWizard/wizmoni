export const AZURE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const AZURE_TENANT = /^(?:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+)$/i;
export const AZURE_GROUP = /^[\p{L}\p{N}_().-]{1,90}$/u;

export const AZURE_CLOUDS = ['public', 'usgov', 'china'] as const;
export type AzureCloud = (typeof AZURE_CLOUDS)[number];

export interface AzureHosts {
  login: string;
  management: string;
  logs: string;
  vault: string;
  storage: string;
  portal: string;
}

export const AZURE_HOSTS: Record<AzureCloud, AzureHosts> = {
  public: { login: 'https://login.microsoftonline.com', management: 'https://management.azure.com', logs: 'https://api.loganalytics.azure.com', vault: 'vault.azure.net', storage: 'core.windows.net', portal: 'https://portal.azure.com' },
  usgov: { login: 'https://login.microsoftonline.us', management: 'https://management.usgovcloudapi.net', logs: 'https://api.loganalytics.us', vault: 'vault.usgovcloudapi.net', storage: 'core.usgovcloudapi.net', portal: 'https://portal.azure.us' },
  china: { login: 'https://login.chinacloudapi.cn', management: 'https://management.chinacloudapi.cn', logs: 'https://api.loganalytics.azure.cn', vault: 'vault.azure.cn', storage: 'core.chinacloudapi.cn', portal: 'https://portal.azure.cn' },
};

/** The application that AKS clusters with Microsoft Entra sign-in accept tokens for, the same in every tenant. */
export const AKS_SCOPE = '6dae42f8-4368-4678-94ff-3960e28e3630/.default';

export const AZURE_TYPES = {
  containerApp: 'Microsoft.App/containerApps',
  containerJob: 'Microsoft.App/jobs',
  appService: 'Microsoft.Web/sites',
  vm: 'Microsoft.Compute/virtualMachines',
  postgres: 'Microsoft.DBforPostgreSQL/flexibleServers',
  redis: 'Microsoft.Cache/redis',
  managedRedis: 'Microsoft.Cache/redisEnterprise',
  aks: 'Microsoft.ContainerService/managedClusters',
} as const;
export type AzureKind = keyof typeof AZURE_TYPES;

/** The versions of the management API each part of wizmoni was written for. */
export const AZURE_API = {
  app: '2025-01-01',
  web: '2024-04-01',
  compute: '2024-07-01',
  disk: '2024-03-02',
  postgres: '2024-08-01',
  redis: '2024-11-01',
  managedRedis: '2025-04-01',
  aks: '2025-05-01',
  metrics: '2023-10-01',
  insights: '2015-04-01',
  network: '2024-05-01',
  graph: '2022-10-01',
  subscriptions: '2022-12-01',
  resources: '2021-04-01',
  cost: '2024-08-01',
  security: '2020-01-01',
  alerts: '2022-01-01',
  roles: '2022-04-01',
  gatewayWaf: '2026-01-01',
  frontDoorWaf: '2026-04-01',
  storage: '2023-05-01',
  vaults: '2023-07-01',
  diagnostics: '2021-05-01-preview',
  pricings: '2024-01-01',
  workspaces: '2023-09-01',
  vault: '7.4',
  blob: '2024-11-04',
} as const;

const part = encodeURIComponent;

export interface AzureTarget {
  subscription: string;
  group: string;
  name: string;
}

export function azureId(kind: AzureKind, target: AzureTarget): string {
  if (!AZURE_ID.test(target.subscription)) throw new Error('The Azure subscription is not a valid id.');
  if (!target.group || !target.name) throw new Error('The resource group or the name of the Azure resource is missing.');
  return `/subscriptions/${target.subscription}/resourceGroups/${part(target.group)}/providers/${AZURE_TYPES[kind]}/${part(target.name)}`;
}

/** An app of App Service, or one of its deployment slots, which is written `app/slot`. */
export function azureSiteId(target: AzureTarget): string {
  const [name, slot] = target.name.split('/');
  const id = azureId('appService', { ...target, name });
  return slot ? `${id}/slots/${part(slot)}` : id;
}

/** The parts of an id Azure gives: subscription, group, type and name; children (`…/revisions/x`) count as part of the name. */
export function readAzureId(id: string): (AzureTarget & { type: string }) | null {
  const match = /^\/subscriptions\/([^/]+)\/resourceGroups\/([^/]+)\/providers\/([^/]+\/[^/]+)\/(.+)$/i.exec(id);
  return match ? { subscription: match[1], group: decodeURIComponent(match[2]), type: match[3], name: decodeURIComponent(match[4]) } : null;
}

export function azurePortal(cloud: AzureCloud, id: string): string {
  return `${AZURE_HOSTS[cloud].portal}/#@/resource${id}/overview`;
}
