import type { AccessScope } from '@/core/bots/model';
import type { Area, ClaimOverrides } from '@/core/auth/claims';
import { shutBy } from '@/core/auth/claims';
import type { Feature } from '@/core/auth/features';
import type { Role } from '@/core/auth/roles';

export const ASSISTANT_GRANTS = [
  'metrics',
  'resources',
  'logs',
  'traces',
  'explorer',
  'data',
  'findings',
  'incidents',
  'status',
  'notifications',
  'delivery',
  'tests',
  'costs',
  'dashboards',
  'automation',
  'security',
  'help',
  'bots',
  'audit',
  'changes',
] as const;
export type AssistantGrant = (typeof ASSISTANT_GRANTS)[number];
export type AssistantGrants = Record<AssistantGrant, boolean>;
export type AssistantOverrides = Partial<AssistantGrants>;

const all = (value: boolean): AssistantGrants => Object.fromEntries(ASSISTANT_GRANTS.map((grant) => [grant, value])) as AssistantGrants;
const only = (grants: readonly AssistantGrant[]): AssistantGrants => ({ ...all(false), ...Object.fromEntries(grants.map((grant) => [grant, true])) });

export const FULL_ACCESS: AssistantGrants = all(true);

export const DEFAULT_ASSISTANT: Record<Role, AssistantGrants> = {
  OWNER: all(true),
  ADMIN: all(true),
  DEVELOPER: { ...all(true), audit: false, bots: false },
  EDITOR: only(['dashboards', 'help', 'findings', 'incidents', 'status', 'metrics', 'changes']),
  SUPPORT: only(['help', 'incidents', 'status', 'findings', 'notifications', 'dashboards', 'bots', 'logs', 'traces']),
  VIEWER: only(['metrics', 'resources', 'explorer', 'findings', 'incidents', 'status', 'notifications', 'delivery', 'tests', 'costs', 'dashboards', 'automation', 'help']),
};

export const FIXED_ASSISTANT_ROLES: readonly Role[] = ['OWNER'];
const FULL_ROLES: readonly Role[] = ['OWNER', 'ADMIN'];

export function isAssistantGrant(value: unknown): value is AssistantGrant {
  return typeof value === 'string' && (ASSISTANT_GRANTS as readonly string[]).includes(value);
}

export function parseAssistant(value: unknown): AssistantOverrides {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: AssistantOverrides = {};
  for (const [key, flag] of Object.entries(value as Record<string, unknown>)) if (isAssistantGrant(key) && typeof flag === 'boolean') out[key] = flag;
  return out;
}

export function roleAssistant(role: Role, templates: Partial<Record<Role, AssistantOverrides>>): AssistantGrants {
  if (FULL_ROLES.includes(role)) return FULL_ACCESS;
  return { ...DEFAULT_ASSISTANT[role], ...(templates[role] ?? {}) };
}

export function assistantOf(role: Role, templates: Partial<Record<Role, AssistantOverrides>>, overrides: AssistantOverrides | null | undefined): AssistantGrants {
  if (FIXED_ASSISTANT_ROLES.includes(role)) return FULL_ACCESS;
  return { ...roleAssistant(role, templates), ...(overrides ?? {}) };
}

export function assistantOverridesAgainst(base: AssistantGrants, wanted: AssistantGrants): AssistantOverrides {
  const out: AssistantOverrides = {};
  for (const grant of ASSISTANT_GRANTS) if (wanted[grant] !== base[grant]) out[grant] = wanted[grant];
  return out;
}

export function grantsAbove(actor: AssistantGrants, wanted: AssistantGrants, baselines: readonly AssistantGrants[]): AssistantGrant[] {
  return ASSISTANT_GRANTS.filter((grant) => wanted[grant] && !actor[grant] && baselines.every((base) => !base[grant]));
}

export function grantedList(grants: AssistantGrants): AssistantGrant[] {
  return ASSISTANT_GRANTS.filter((grant) => grants[grant]);
}

export const GRANT_DOORS: Record<AssistantGrant, readonly (Area | Feature)[]> = {
  metrics: ['resources'],
  resources: ['resources'],
  logs: ['resources.logs'],
  traces: ['resources.traces'],
  explorer: ['resources.explorer'],
  data: ['resources.explorer.performance', 'resources.explorer.contents', 'resources.explorer.sql'],
  findings: ['insights'],
  incidents: ['incidents'],
  status: ['reliability'],
  notifications: ['notifications'],
  delivery: ['delivery'],
  tests: ['tests'],
  costs: ['costs'],
  dashboards: ['dashboards'],
  automation: ['flows', 'backups'],
  security: ['security'],
  help: ['help'],
  bots: ['bots'],
  audit: [],
  changes: ['assistant.act'],
};

export function withinClaims(grants: AssistantGrants, layers: readonly ClaimOverrides[]): AssistantGrants {
  const out = { ...grants };
  for (const grant of ASSISTANT_GRANTS) {
    const doors = GRANT_DOORS[grant];
    if (doors.length && doors.every((door) => layers.some((layer) => shutBy(layer, door)))) out[grant] = false;
  }
  return out;
}

export function isFullAccess(grants: AssistantGrants): boolean {
  return ASSISTANT_GRANTS.every((grant) => grants[grant]);
}

export function scopesOfGrants(grants: AssistantGrants): Set<AccessScope> {
  const scopes = new Set<AccessScope>();
  if (grants.status) scopes.add('status');
  if (grants.help) scopes.add('help');
  if (grants.resources) {
    scopes.add('resources');
    scopes.add('jobs');
  }
  if (grants.metrics) scopes.add('metrics');
  if (grants.logs) scopes.add('logs');
  if (grants.findings) scopes.add('findings');
  if (grants.incidents) scopes.add('incidents');
  if (grants.automation) scopes.add('automation');
  if (grants.delivery) scopes.add('delivery');
  if (grants.tests) scopes.add('tests');
  if (grants.costs) scopes.add('costs');
  if (grants.dashboards) scopes.add('dashboards');
  if (grants.security) scopes.add('security');
  return scopes;
}

const TOOL_GRANTS: Record<string, AssistantGrant> = {
  list_findings: 'findings',
  list_rules: 'findings',
  list_incidents: 'incidents',
  get_incident: 'incidents',
  get_status_page: 'status',
  list_releases: 'delivery',
  list_pipelines: 'delivery',
  list_pull_requests: 'delivery',
  list_deploy_checks: 'delivery',
  list_environments: 'delivery',
  get_installation: 'delivery',
  list_test_runs: 'tests',
  list_job_runs: 'resources',
  get_resource: 'resources',
  list_resources: 'resources',
  get_costs: 'costs',
  list_dashboards: 'dashboards',
  read_dashboard: 'dashboards',
  propose_change: 'changes',
  search_logs: 'logs',
  list_metrics: 'metrics',
  metric_history: 'metrics',
  list_trace_services: 'traces',
  search_traces: 'traces',
  get_trace: 'traces',
  explorer_queries: 'explorer',
  sql_schema: 'explorer',
  list_notifications: 'notifications',
  get_security: 'security',
  search_audit: 'audit',
  list_bot_conversations: 'bots',
  read_bot_conversation: 'bots',
  list_flows: 'automation',
};

export function grantOfTool(name: string): AssistantGrant | null {
  return TOOL_GRANTS[name] ?? null;
}

export function explorerGrant(permission: 'view' | 'operate' | 'configure' | 'admin'): AssistantGrant {
  return permission === 'view' ? 'explorer' : 'data';
}

export function toolAllowed(name: string, grants: AssistantGrants): boolean {
  if (name === 'explorer_query' || name === 'explorer_queries' || name === 'sql_schema') return grants.explorer || grants.data;
  const grant = grantOfTool(name);
  return grant === null || grants[grant];
}
