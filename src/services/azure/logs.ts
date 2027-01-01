import type { KustoAnswer, WorkspaceShape } from '@/core/azure/logs';
import { appServiceQuery, azureEntries, azureLogKind, containerAppQuery, machineQuery, postgresQuery } from '@/core/azure/logs';
import { AZURE_API, azurePortal, readAzureId, azureSiteId } from '@/core/azure/places';
import type { AzureHost } from '@/core/hosts/target';
import { azureHostId } from '@/core/hosts/target';
import type { LogEntry, LogQuery } from '@/core/logs/query';
import { timestampedLines } from '@/core/logs/query';
import { cachedFor } from '@/services/platforms/cached';
import { azureAccess } from './auth';
import { azureCall, AzureError, azurePages, azureSend, azureText } from './client';
import { containerApp } from './container-apps';
import { containerJob } from './container-jobs';

const DIAGNOSTICS = '2021-05-01-preview';
const RULES = '2022-06-01';
const WHERE_MS = 10 * 60_000;

export interface AzureLogs {
  entries: LogEntry[];
  truncated: boolean;
  consoleUrl: string | null;
  origin: 'log_analytics' | 'app_service';
}

interface Workspace {
  customerId: string;
  id: string | null;
  shape: WorkspaceShape;
}

async function customerOf(credentialId: string | null, workspaceId: string): Promise<string> {
  const { customerId } = (await azureCall<{ properties?: { customerId?: string } }>(credentialId, workspaceId, { version: AZURE_API.workspaces })).properties ?? {};
  if (!customerId) throw new Error('logs.note.azureNone');
  return customerId;
}

/** The workspace the diagnostic settings of a resource send its logs to. */
async function diagnosticsOf(credentialId: string | null, id: string): Promise<Workspace | null> {
  const settings = await azurePages<{ properties?: { workspaceId?: string; logAnalyticsDestinationType?: string | null; logs?: { enabled?: boolean }[] } }>(credentialId, `${id}/providers/Microsoft.Insights/diagnosticSettings`, { version: DIAGNOSTICS });
  const used = settings.find((item) => item.properties?.workspaceId && item.properties.logs?.some((log) => log.enabled));
  const workspace = used?.properties?.workspaceId;
  return workspace ? { customerId: await customerOf(credentialId, workspace), id: workspace, shape: used.properties?.logAnalyticsDestinationType === 'Dedicated' ? 'own' : 'shared' } : null;
}

async function environmentWorkspace(credentialId: string | null, environmentId: string | undefined): Promise<Workspace | null> {
  if (!environmentId) return null;
  const { appLogsConfiguration: logs } = (await azureCall<{ properties?: { appLogsConfiguration?: { destination?: string | null; logAnalyticsConfiguration?: { customerId?: string } } } }>(credentialId, environmentId, { version: AZURE_API.app })).properties ?? {};
  const customerId = logs?.logAnalyticsConfiguration?.customerId;
  if (customerId) return { customerId, id: null, shape: 'custom' };
  const found = await diagnosticsOf(credentialId, environmentId);
  return found && { ...found, shape: 'own' };
}

/** The workspace a machine writes to is named by the data collection rules that are tied to it. */
async function machineWorkspace(credentialId: string | null, id: string): Promise<Workspace | null> {
  const ties = await azurePages<{ properties?: { dataCollectionRuleId?: string } }>(credentialId, `${id}/providers/Microsoft.Insights/dataCollectionRuleAssociations`, { version: RULES });
  for (const rule of ties.flatMap((tie) => tie.properties?.dataCollectionRuleId ?? [])) {
    const found = await azureCall<{ properties?: { destinations?: { logAnalytics?: { workspaceResourceId?: string; workspaceId?: string }[] } } }>(credentialId, rule, { version: RULES });
    const [workspace] = found.properties?.destinations?.logAnalytics ?? [];
    if (workspace?.workspaceResourceId) return { customerId: workspace.workspaceId ?? (await customerOf(credentialId, workspace.workspaceResourceId)), id: workspace.workspaceResourceId, shape: 'own' };
  }
  return null;
}

function workspaceOf(credentialId: string | null, host: AzureHost): Promise<Workspace | null> {
  const id = host.type === 'azure_app_service' ? azureSiteId(host) : azureHostId(host);
  return cachedFor(`azure:workspace:${credentialId}:${id}`, WHERE_MS, async () => {
    if (host.type === 'azure_container_app' || host.type === 'azure_container_job') {
      const { environmentId, managedEnvironmentId } = ((host.type === 'azure_container_app' ? await containerApp(credentialId, host) : await containerJob(credentialId, host)).properties ?? {}) as { environmentId?: string; managedEnvironmentId?: string };
      return environmentWorkspace(credentialId, environmentId ?? managedEnvironmentId);
    }
    return host.type === 'azure_vm' ? machineWorkspace(credentialId, id) : diagnosticsOf(credentialId, id);
  });
}

export async function queryWorkspace(credentialId: string | null, workspace: string, query: string, range: { from: number; to: number }): Promise<KustoAnswer> {
  const { hosts } = await azureAccess(credentialId);
  const { token } = await azureAccess(credentialId, `${hosts.logs}/.default`);
  const timespan = `${new Date(range.from).toISOString()}/${new Date(range.to).toISOString()}`;
  const response = await azureSend(`${hosts.logs}/v1/workspaces/${encodeURIComponent(workspace)}/query`, token, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query, timespan }), timeoutMs: 45_000 });
  return (await response.json()) as KustoAnswer;
}

/** Without a workspace App Service still keeps the last lines its container wrote. */
async function siteLogs(credentialId: string | null, host: AzureHost, name: string): Promise<LogEntry[]> {
  return timestampedLines(await azureText(credentialId, `${azureSiteId(host)}/containerlogs`, { method: 'POST', version: AZURE_API.web }), name);
}

export async function azureLogs(credentialId: string | null, host: AzureHost, query: LogQuery, only: { execution?: string; container?: string } = {}): Promise<AzureLogs> {
  const kind = azureLogKind(host);
  if (!kind) throw new Error('logs.note.noHost');
  const workspace = await workspaceOf(credentialId, host);
  if (!workspace) {
    if (kind !== 'appService') throw new Error(kind === 'vm' ? 'logs.note.azureMachine' : 'logs.note.azureNone');
    const entries = await siteLogs(credentialId, host, host.name).catch((error: unknown) => {
      if (error instanceof AzureError && (error.status === 404 || error.status === 400)) throw new Error('logs.note.azureNone');
      throw error;
    });
    if (!entries.length) throw new Error('logs.note.azureNone');
    return { entries, truncated: false, consoleUrl: null, origin: 'app_service' };
  }
  const wanted = query.limit + 1;
  const id = host.type === 'azure_app_service' ? azureSiteId(host) : azureHostId(host);
  const text = {
    containerApps: () => containerAppQuery({ kind: host.type === 'azure_container_job' ? 'job' : 'app', name: host.name, ...only }, workspace.shape, query.text, wanted),
    appService: () => appServiceQuery(id, query.text, wanted),
    postgres: () => postgresQuery(id, workspace.shape, query.text, wanted),
    vm: () => machineQuery(id, query.text, wanted),
  }[kind]();
  const entries = azureEntries(await queryWorkspace(credentialId, workspace.customerId, text, query), host.name);
  const { cloud } = await azureAccess(credentialId);
  return { entries, truncated: entries.length > query.limit, consoleUrl: workspace.id && readAzureId(workspace.id) ? azurePortal(cloud, workspace.id).replace(/\/overview$/, '/logs') : null, origin: 'log_analytics' };
}

