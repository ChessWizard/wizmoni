import type { LogEntry, LogLevel } from '../logs/query';
import { levelOfText } from '../logs/query';
import type { AzureHost } from '../hosts/target';

/** A text in a query of Log Analytics. */
export const kqlText = (value: string): string => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ')}"`;

const has = (text: string): string => (text ? `\n| where text contains ${kqlText(text)}` : '');
const newest = (limit: number): string => `\n| order by at desc\n| take ${Math.max(1, Math.round(limit))}`;
const either = (first: string, second: string): string => `coalesce(tostring(column_ifexists("${first}", "")), tostring(column_ifexists("${second}", "")))`;

export type WorkspaceShape = 'custom' | 'own' | 'shared';

/**
 * What a container app or one of its jobs wrote, and what the platform said about it. An
 * environment that writes to a workspace itself fills tables whose columns carry their type in
 * their name; one with diagnostic settings fills the tables of Azure.
 */
export function containerAppQuery(target: { kind: 'app' | 'job'; name: string; execution?: string; container?: string }, shape: WorkspaceShape, text: string, limit: number): string {
  const container = target.container ? `\n| where container == ${kqlText(target.container)}` : '';
  if (shape === 'custom') {
    const group = either('ContainerGroupName_s', 'ContainerGroupName_g');
    const own = target.execution
      ? `where source startswith ${kqlText(target.execution)}`
      : target.kind === 'app'
        ? `where ${either('ContainerAppName_s', 'ContainerAppName')} == ${kqlText(target.name)}`
        : `where ${either('ContainerJobName_s', 'JobName_s')} == ${kqlText(target.name)} or source startswith ${kqlText(`${target.name}-`)}`;
    const part = (table: string, stream: string, level: string): string => `(${table}\n| extend source = ${group}\n| ${own}\n| project at = TimeGenerated, text = tostring(column_ifexists("Log_s", "")), source, stream = ${stream}, container = tostring(column_ifexists("ContainerName_s", "")), revision = tostring(column_ifexists("RevisionName_s", "")), level = ${level})`;
    return `union isfuzzy=true ${part('ContainerAppConsoleLogs_CL', 'tostring(column_ifexists("Stream_s", ""))', '""')}, ${part('ContainerAppSystemLogs_CL', '"system"', 'tostring(column_ifexists("Type_s", ""))')}${container}${has(text)}${newest(limit)}`;
  }
  const own = target.execution ? `where ContainerGroupName startswith ${kqlText(target.execution)}` : target.kind === 'app' ? `where ContainerAppName == ${kqlText(target.name)}` : `where JobName == ${kqlText(target.name)} or ContainerGroupName startswith ${kqlText(`${target.name}-`)}`;
  return `ContainerAppConsoleLogs\n| ${own}\n| project at = TimeGenerated, text = Log, source = ContainerGroupName, stream = Stream, container = ContainerName, revision = RevisionName, level = ""${container}${has(text)}${newest(limit)}`;
}

/** Requests are written as the lines a web server writes, so that they are read like those of any other. */
export function appServiceQuery(id: string, text: string, limit: number): string {
  const own = `where _ResourceId =~ ${kqlText(id)}`;
  const path = 'strcat(CsUriStem, iff(isempty(CsUriQuery), "", strcat("?", CsUriQuery)))';
  const request = `strcat(CIp, " - - [", format_datetime(TimeGenerated, "yyyy-MM-dd HH:mm:ss"), "] \\"", CsMethod, " ", ${path}, " HTTP/1.1\\" ", ScStatus, " ", ScBytes, " \\"", Referer, "\\" \\"", UserAgent, "\\" ", TimeTaken / 1000.0)`;
  const said = `(AppServiceConsoleLogs\n| ${own}\n| project at = TimeGenerated, text = ResultDescription, source = Host, stream = "console", container = ContainerId, revision = "", level = Level)`;
  const asked = `(AppServiceHTTPLogs\n| ${own}\n| project at = TimeGenerated, text = ${request}, source = ComputerName, stream = "http", container = "", revision = "", level = iff(ScStatus >= 500, "Error", iff(ScStatus >= 400, "Warning", "Informational")))`;
  return `union isfuzzy=true ${said}, ${asked}${has(text)}${newest(limit)}`;
}

export function postgresQuery(id: string, shape: WorkspaceShape, text: string, limit: number): string {
  const own = `where _ResourceId =~ ${kqlText(id)}`;
  if (shape === 'own') return `PGSQLServerLogs\n| ${own}\n| project at = TimeGenerated, text = strcat(Message, iff(isempty(Detail), "", strcat("\\nDETAIL: ", Detail)), iff(isempty(Statement), "", strcat("\\nSTATEMENT: ", Statement))), source = LogicalServerName, stream = "", container = "", revision = "", level = ErrorLevel${has(text)}${newest(limit)}`;
  return `AzureDiagnostics\n| ${own}\n| where Category == "PostgreSQLLogs"\n| project at = TimeGenerated, text = tostring(column_ifexists("Message", "")), source = Resource, stream = "", container = "", revision = "", level = tostring(column_ifexists("errorLevel_s", ""))${has(text)}${newest(limit)}`;
}

export function machineQuery(id: string, text: string, limit: number): string {
  const own = `where _ResourceId =~ ${kqlText(id)}`;
  return `union isfuzzy=true (Syslog\n| ${own}\n| project at = TimeGenerated, text = SyslogMessage, source = ProcessName, stream = Facility, container = "", revision = "", level = SeverityLevel), (Event\n| ${own}\n| project at = TimeGenerated, text = RenderedDescription, source = Source, stream = EventLog, container = "", revision = "", level = EventLevelName)${has(text)}${newest(limit)}`;
}

/** The severities of Azure's tables, of syslog and of PostgreSQL. */
export function levelOfAzure(level: string, text: string): LogLevel {
  switch (level.toLowerCase()) {
    case 'emerg':
    case 'alert':
    case 'crit':
    case 'critical':
    case 'err':
    case 'error':
    case 'fatal':
    case 'panic':
      return 'error';
    case 'warning':
    case 'warn':
      return 'warn';
    case 'debug':
    case 'verbose':
    case 'debug1':
    case 'debug2':
    case 'debug3':
    case 'debug4':
    case 'debug5':
      return 'debug';
    case 'notice':
    case 'info':
    case 'information':
    case 'informational':
    case 'normal':
    case 'log':
      return 'info';
    default:
      return levelOfText(text);
  }
}

export interface KustoAnswer {
  tables?: { name?: string; columns?: { name?: string }[]; rows?: unknown[][] }[];
}

export function azureEntries(answer: KustoAnswer, name: string): LogEntry[] {
  const table = answer.tables?.find((item) => item.name === 'PrimaryResult') ?? answer.tables?.[0];
  const columns = (table?.columns ?? []).map((column) => column.name ?? '');
  return (table?.rows ?? []).map((row) => {
    const at = (column: string): string => {
      const value = row[columns.indexOf(column)];
      return value === null || value === undefined ? '' : String(value);
    };
    const text = at('text').replace(/\s+$/, '');
    const kept = { stream: at('stream') || undefined, container: at('container') || undefined, revision: at('revision') || undefined };
    return { at: Date.parse(at('at')) || 0, level: levelOfAzure(at('level'), text), text, source: at('source') || name, fields: Object.values(kept).some(Boolean) ? kept : undefined };
  });
}

export const azureLogKind = (host: AzureHost): 'containerApps' | 'appService' | 'postgres' | 'vm' | null =>
  ({ azure_container_app: 'containerApps', azure_container_job: 'containerApps', azure_app_service: 'appService', azure_postgres: 'postgres', azure_vm: 'vm', azure_redis: null } as const)[host.type];
