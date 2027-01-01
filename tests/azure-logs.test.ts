import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AzureHost } from '@/core/hosts/target';
import type { LogQuery } from '@/core/logs/query';
import { forgetAzureTokens } from '@/services/azure/auth';
import { azureLogs } from '@/services/azure/logs';
import { forgetReads } from '@/services/platforms/cached';
import type { CloudAnswer, CloudCall, FakeCredential } from './helpers/fake-cloud';
import { AZURE, azureCredential, credentialTable, fakeCloud, isAzureToken } from './helpers/fake-cloud';

const rows: FakeCredential[] = [];
vi.mock('@/services/db/client', () => ({ prisma: new Proxy({}, { get: (_target, name) => (credentialTable(rows) as Record<string, unknown>)[name as string] }) }));
vi.mock('@/services/auth/crypto', () => ({ decryptSecret: (value: string | null) => value, encryptSecret: (value: string) => value }));

const GROUP = `/subscriptions/${AZURE.subscription}/resourceGroups/shop`;
const WORKSPACE = `${GROUP}/providers/Microsoft.OperationalInsights/workspaces/logs`;
const CUSTOMER = '44444444-4444-4444-8444-444444444444';
const TO = Date.parse('2026-12-30T10:00:00Z');
const query = (over: Partial<LogQuery> = {}): LogQuery => ({ from: TO - 3_600_000, to: TO, level: 'all', text: '', limit: 100, source: '', ...over });
const host = (type: AzureHost['type'], name: string): AzureHost => ({ type, subscription: AZURE.subscription, group: 'shop', name });
const COLUMNS = ['at', 'text', 'source', 'stream', 'container', 'revision', 'level'];

let answer: (call: CloudCall, path: string) => CloudAnswer | undefined;
let lines: unknown[][];
let cloud: ReturnType<typeof fakeCloud>;
const asked = () => cloud.calls.filter((call) => call.url.hostname === 'api.loganalytics.azure.com');

beforeEach(() => {
  forgetReads();
  rows.splice(0, rows.length, azureCredential('azure'));
  lines = [];
  answer = () => undefined;
  cloud = fakeCloud((call) => {
    const path = decodeURIComponent(call.url.pathname);
    if (isAzureToken(call)) return { json: { access_token: `token for ${call.form.get('scope')}`, expires_in: 3600 } };
    if (call.url.hostname === 'api.loganalytics.azure.com') return { json: { tables: [{ name: 'PrimaryResult', columns: COLUMNS.map((name) => ({ name })), rows: lines }] } };
    if (path === WORKSPACE) return { json: { properties: { customerId: CUSTOMER } } };
    return answer(call, path);
  });
  vi.stubGlobal('fetch', cloud.fetch);
});
afterEach(() => {
  vi.unstubAllGlobals();
  forgetAzureTokens('azure');
});

const diagnostics = (properties: Record<string, unknown>) => ({ json: { value: [{ properties: { logs: [{ enabled: false }] } }, { properties: { workspaceId: WORKSPACE, logs: [{ enabled: true }], ...properties } }] } });

describe('logs of Container Apps', () => {
  const ENVIRONMENT = `${GROUP}/providers/Microsoft.App/managedEnvironments/shop`;
  let logging: Record<string, unknown>;

  beforeEach(() => {
    logging = { destination: 'log-analytics', logAnalyticsConfiguration: { customerId: CUSTOMER } };
    answer = (_call, path) => {
      if (path === `${GROUP}/providers/Microsoft.App/containerApps/api` || path === `${GROUP}/providers/Microsoft.App/jobs/nightly`) return { json: { properties: { environmentId: ENVIRONMENT } } };
      if (path === ENVIRONMENT) return { json: { properties: { appLogsConfiguration: logging } } };
      return path === `${ENVIRONMENT}/providers/Microsoft.Insights/diagnosticSettings` ? diagnostics({}) : undefined;
    };
  });

  it('are asked for in the workspace of the environment, with a token of its own', async () => {
    lines = [['2026-12-30T09:59:00Z', '{"level":"error","message":"Payment refused"}\n', 'api--v7-5d9c-a', 'stderr', 'api', 'api--v7', ''], ['2026-12-30T09:58:00Z', 'Container api was OOMKilled', 'api--v7-5d9c-a', 'system', 'api', 'api--v7', 'Warning'], ['2026-12-30T09:57:00Z', 'ready', null, 'stdout', 'api', 'api--v7', '']];
    const found = await azureLogs('azure', host('azure_container_app', 'api'), query({ text: 'say "hi"' }));
    expect(found.entries.map((entry) => [entry.at, entry.level, entry.source])).toEqual([[Date.parse('2026-12-30T09:59:00Z'), 'error', 'api--v7-5d9c-a'], [Date.parse('2026-12-30T09:58:00Z'), 'warn', 'api--v7-5d9c-a'], [Date.parse('2026-12-30T09:57:00Z'), 'info', 'api']]);
    expect(found).toMatchObject({ truncated: false, origin: 'log_analytics' });
    const [call] = asked();
    expect(call.url.pathname).toBe(`/v1/workspaces/${CUSTOMER}/query`);
    expect(call.headers.get('authorization')).toBe('Bearer token for https://api.loganalytics.azure.com/.default');
    expect(call.json.timespan).toBe('2026-12-30T09:00:00.000Z/2026-12-30T10:00:00.000Z');
    expect(call.json.query).toContain('ContainerAppConsoleLogs_CL');
    expect(call.json.query).toContain('ContainerAppSystemLogs_CL');
    expect(call.json.query).toContain('where text contains "say \\"hi\\""');
    expect(call.json.query).toContain('take 101');
  });

  it('come from Azure’s own tables when the environment writes through diagnostic settings', async () => {
    logging = { destination: 'azure-monitor' };
    await azureLogs('azure', host('azure_container_job', 'nightly'), query(), { execution: 'nightly-29401', container: 'main' });
    expect(asked()[0].json.query).toContain('ContainerAppConsoleLogs\n| where ContainerGroupName startswith "nightly-29401"');
    expect(asked()[0].json.query).toContain('where container == "main"');
  });

  it('say so when nobody keeps them', async () => {
    const before = answer;
    logging = { destination: null };
    answer = (call, path) => (path.endsWith('/diagnosticSettings') ? { json: { value: [] } } : before(call, path));
    await expect(azureLogs('azure', host('azure_container_app', 'api'), query())).rejects.toThrow('logs.note.azureNone');
  });
});

describe('logs of the rest of Azure', () => {
  const SITE = `${GROUP}/providers/Microsoft.Web/sites/shop`;
  const DATABASE = `${GROUP}/providers/Microsoft.DBforPostgreSQL/flexibleServers/orders`;
  const VM = `${GROUP}/providers/Microsoft.Compute/virtualMachines/db-1`;
  const RULE = `${GROUP}/providers/Microsoft.Insights/dataCollectionRules/linux`;

  it('reads an app of App Service from its workspace, or the last lines of its container', async () => {
    answer = (_call, path) => (path === `${SITE}/slots/staging/providers/Microsoft.Insights/diagnosticSettings` ? diagnostics({}) : undefined);
    lines = [['2026-12-30T09:59:00Z', '10.0.0.1 - - [2026-12-30 09:59:00] "GET /cart HTTP/1.1" 502 0 "" "" 1.2', 'lw1', 'http', '', '', 'Error']];
    const found = await azureLogs('azure', host('azure_app_service', 'shop/staging'), query());
    expect(found.entries).toMatchObject([{ level: 'error', source: 'lw1', fields: { stream: 'http' } }]);
    expect(found.consoleUrl).toBe(`https://portal.azure.com/#@/resource${WORKSPACE}/logs`);
    expect(asked()[0].json.query).toContain(`where _ResourceId =~ "${SITE}/slots/staging"`);

    answer = (call, path) => (path.endsWith('/diagnosticSettings') ? { json: { value: [] } } : path === `${SITE}/containerlogs` && call.method === 'POST' ? { text: '2026-12-30T09:58:59.123456Z INFO: Uvicorn running\n2026-12-30T09:59:59.123456Z ERROR: boom\n' } : undefined);
    const last = await azureLogs('azure', host('azure_app_service', 'shop'), query());
    expect([last.origin, last.entries.map((entry) => [entry.at, entry.level])]).toEqual(['app_service', [[Date.parse('2026-12-30T09:58:59.123Z'), 'info'], [Date.parse('2026-12-30T09:59:59.123Z'), 'error']]]);

    answer = (_call, path) => (path.endsWith('/diagnosticSettings') ? { json: { value: [] } } : undefined);
    await expect(azureLogs('azure', host('azure_app_service', 'other'), query())).rejects.toThrow('logs.note.azureNone');
  });

  it('reads a database from the table its settings fill', async () => {
    let shape: Record<string, unknown> = { logAnalyticsDestinationType: 'Dedicated' };
    answer = (_call, path) => (path === `${DATABASE}/providers/Microsoft.Insights/diagnosticSettings` ? diagnostics(shape) : undefined);
    lines = [['2026-12-30T09:59:00Z', 'relation "orders" does not exist', 'orders', '', '', '', 'ERROR'], ['2026-12-30T09:58:00Z', 'checkpoint complete', 'orders', '', '', '', 'LOG']];
    expect((await azureLogs('azure', host('azure_postgres', 'orders'), query({ limit: 1 })))).toMatchObject({ truncated: true, entries: [{ level: 'error' }, { level: 'info' }] });
    expect(asked()[0].json.query).toContain('PGSQLServerLogs');
    shape = { logAnalyticsDestinationType: null };
    forgetReads();
    await azureLogs('azure', host('azure_postgres', 'orders'), query());
    expect(asked()[1].json.query).toContain('AzureDiagnostics');
  });

  it('reads a machine where its data collection rule sends its lines, and says when it has none', async () => {
    let ties = [{ properties: { dataCollectionRuleId: RULE } }];
    answer = (_call, path) => {
      if (path === `${VM}/providers/Microsoft.Insights/dataCollectionRuleAssociations`) return { json: { value: ties } };
      return path === RULE ? { json: { properties: { destinations: { logAnalytics: [{ workspaceResourceId: WORKSPACE, workspaceId: CUSTOMER }] } } } } : undefined;
    };
    lines = [['2026-12-30T09:59:00Z', 'Out of memory: Killed process 812 (node)', 'kernel', 'kern', '', '', 'err']];
    expect((await azureLogs('azure', host('azure_vm', 'db-1'), query())).entries).toMatchObject([{ level: 'error', source: 'kernel' }]);
    expect(asked()[0].json.query).toContain('Syslog');
    ties = [];
    forgetReads();
    await expect(azureLogs('azure', host('azure_vm', 'db-1'), query())).rejects.toThrow('logs.note.azureMachine');
    await expect(azureLogs('azure', host('azure_redis', 'shop'), query())).rejects.toThrow('logs.note.noHost');
  });
});
