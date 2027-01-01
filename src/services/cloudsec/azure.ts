import type { FirewallRule, FlexibleServer } from '@/core/azure/postgres';
import { AZURE_API, AZURE_TYPES } from '@/core/azure/places';
import type { AksCluster, Assessment, AssessmentKind, AzureFace, BlobContainer, DefenderAlert, DefenderPlan, DiagnosticSetting, KeyVault, NetworkGroup, RoleAssignment, StorageAccount, WebApp } from '@/core/cloudsec/azure';
import { aksIssues, alertIssues, assessmentIssues, assignmentIssues, azureScope, defenderIssues, loggingIssues, nsgIssues, publicContainers, serverIssues, storageIssues, vaultIssues, webAppIssues } from '@/core/cloudsec/azure';
import type { CloudReading } from '@/core/cloudsec/model';
import { bySeverity } from '@/core/cloudsec/model';
import { inPool } from '@/core/async/pool';
import { azureAccess } from '@/services/azure/auth';
import { azureCall, azurePages } from '@/services/azure/client';
import { readPart } from './parts';

const AT_ONCE = 6;
const LIST_MOST = 2_000;

export async function readAzure(credentialId: string | null, subscription: string, now: number): Promise<CloudReading> {
  const { cloud } = await azureAccess(credentialId);
  const scope = azureScope(subscription, cloud);
  const root = `/subscriptions/${encodeURIComponent(subscription)}`;
  const list = <T,>(provider: string, version: string, query?: Record<string, string>) => azurePages<T>(credentialId, `${root}/providers/${provider}`, { version, query }, LIST_MOST);
  const title = azureCall<{ displayName?: string }>(credentialId, root, { version: AZURE_API.subscriptions }).then((found) => found.displayName ?? subscription, () => subscription);

  const read = await Promise.all([
    readPart('provider', 'Microsoft.Security/alerts/read', async () => {
      const alerts = await list<DefenderAlert>('Microsoft.Security/alerts', AZURE_API.alerts);
      return { issues: alertIssues(scope, alerts), count: alerts.length };
    }, 'Defender for Cloud'),
    readPart('advice', 'Microsoft.Security/assessments/read, Microsoft.Security/assessmentMetadata/read', async () => {
      const [found, kinds] = await Promise.all([list<Assessment>('Microsoft.Security/assessments', AZURE_API.security), list<AssessmentKind>('Microsoft.Security/assessmentMetadata', AZURE_API.security).catch((): AssessmentKind[] => [])]);
      return { issues: assessmentIssues(scope, found, kinds), count: found.length };
    }, 'Defender for Cloud'),
    readPart('identity', 'Microsoft.Authorization/roleAssignments/read', async () => {
      const assignments = await list<RoleAssignment>('Microsoft.Authorization/roleAssignments', AZURE_API.roles);
      return { issues: assignmentIssues(scope, assignments), count: assignments.length };
    }),
    readPart('network', 'Microsoft.Network/networkSecurityGroups/read, Microsoft.Network/networkInterfaces/read', async () => {
      const [groups, faces] = await Promise.all([list<NetworkGroup>('Microsoft.Network/networkSecurityGroups', AZURE_API.network), list<AzureFace>('Microsoft.Network/networkInterfaces', AZURE_API.network).catch(() => null)]);
      return { issues: nsgIssues(scope, groups, faces), count: groups.length };
    }),
    readPart('storage', 'Microsoft.Storage/storageAccounts/read, Microsoft.Storage/storageAccounts/blobServices/containers/read', async () => {
      const accounts = await list<StorageAccount>('Microsoft.Storage/storageAccounts', AZURE_API.storage);
      const open = await inPool(accounts.filter((account) => account.id && account.properties?.allowBlobPublicAccess), AT_ONCE, async ({ id = '' }) => {
        const containers = await azurePages<BlobContainer>(credentialId, `${id}/blobServices/default/containers`, { version: AZURE_API.storage }, LIST_MOST).catch((): BlobContainer[] => []);
        return [id, publicContainers(containers)] as const;
      });
      return { issues: storageIssues(scope, accounts, new Map(open)), count: accounts.length };
    }),
    readPart('vaults', 'Microsoft.KeyVault/vaults/read', async () => {
      const vaults = await list<KeyVault>('Microsoft.KeyVault/vaults', AZURE_API.vaults);
      return { issues: vaultIssues(scope, vaults), count: vaults.length };
    }),
    readPart('databases', 'Microsoft.DBforPostgreSQL/flexibleServers/read, …/firewallRules/read, …/configurations/read', async () => {
      const servers = await list<FlexibleServer>(AZURE_TYPES.postgres, AZURE_API.postgres);
      const facts = await inPool(servers, AT_ONCE, async (server) => {
        const [rules, tls] = await Promise.all([
          azurePages<FirewallRule>(credentialId, `${server.id}/firewallRules`, { version: AZURE_API.postgres }).catch(() => null),
          azureCall<{ properties?: { value?: string } }>(credentialId, `${server.id}/configurations/require_secure_transport`, { version: AZURE_API.postgres }).then((found) => found.properties?.value?.toLowerCase() !== 'off').catch(() => null),
        ]);
        return { server, rules, tls };
      });
      return { issues: serverIssues(scope, facts), count: servers.length };
    }),
    readPart('clusters', 'Microsoft.ContainerService/managedClusters/read', async () => {
      const clusters = await list<AksCluster>(AZURE_TYPES.aks, AZURE_API.aks);
      return { issues: aksIssues(scope, clusters), count: clusters.length };
    }),
    readPart('apps', 'Microsoft.Web/sites/read', async () => {
      const apps = await list<WebApp>(AZURE_TYPES.appService, AZURE_API.web);
      return { issues: webAppIssues(scope, apps), count: apps.length };
    }),
    readPart('logging', 'Microsoft.Insights/diagnosticSettings/read, Microsoft.Security/pricings/read', async () => {
      const [settings, plans] = await Promise.all([
        list<DiagnosticSetting>('Microsoft.Insights/diagnosticSettings', AZURE_API.diagnostics),
        list<DefenderPlan>('Microsoft.Security/pricings', AZURE_API.pricings).catch(() => null),
      ]);
      return { issues: [...loggingIssues(scope, settings), ...(plans ? defenderIssues(scope, plans) : [])], count: settings.length };
    }),
  ]);
  return { ...scope, title: await title, at: now, issues: bySeverity(read.flatMap((item) => item.issues)), parts: read.map((item) => item.reading), guards: [] };
}
