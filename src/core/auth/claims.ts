import type { Role } from './roles';

export const AREAS = [
  'resources',
  'dashboards',
  'insights',
  'reliability',
  'incidents',
  'notifications',
  'assistant',
  'help',
  'delivery',
  'planning',
  'costs',
  'flows',
  'backups',
  'environments',
  'secrets',
  'onprem',
  'tests',
  'security',
  'settings',
  'bots',
  'products',
] as const;
export type Area = (typeof AREAS)[number];

export const CONSOLE_AREAS: readonly Area[] = ['bots', 'products'];
export const PROJECT_AREAS: readonly Area[] = AREAS.filter((area) => !CONSOLE_AREAS.includes(area));

export const LEVELS = ['none', 'view', 'operate', 'configure'] as const;
export type Level = (typeof LEVELS)[number];
export type AreaPermission = 'view' | 'operate' | 'configure';

export type Claims = Record<Area, Level>;
export type ClaimOverrides = Partial<Record<Area, Level>>;

export const AREA_GROUPS = [
  { id: 'observe', areas: ['resources', 'dashboards', 'insights', 'reliability'] },
  { id: 'respond', areas: ['incidents', 'notifications', 'assistant', 'help'] },
  { id: 'operate', areas: ['delivery', 'planning', 'costs', 'flows', 'backups', 'onprem'] },
  { id: 'environments', areas: ['environments', 'secrets'] },
  { id: 'govern', areas: ['tests', 'security', 'settings', 'bots', 'products'] },
] as const satisfies readonly { id: string; areas: readonly Area[] }[];

export const FIXED_ROLES: readonly Role[] = ['OWNER'];
export const EDITABLE_ROLES = ['DEVELOPER', 'EDITOR', 'SUPPORT', 'VIEWER'] as const satisfies readonly Role[];
export type EditableRole = (typeof EDITABLE_ROLES)[number];

const RANK: Record<Level, number> = { none: -1, view: 0, operate: 1, configure: 2 };
const NEEDS: Record<AreaPermission, number> = { view: 0, operate: 1, configure: 2 };

function every(level: Level, rest: ClaimOverrides = {}): Claims {
  return Object.fromEntries(AREAS.map((area) => [area, rest[area] ?? level])) as Claims;
}

export const DEFAULT_CLAIMS: Record<Role, Claims> = {
  OWNER: every('configure'),
  ADMIN: every('configure'),
  DEVELOPER: every('operate', {
    resources: 'configure',
    flows: 'configure',
    tests: 'configure',
    help: 'view',
    costs: 'view',
    security: 'view',
    settings: 'view',
    bots: 'none',
  }),
  EDITOR: every('none', {
    dashboards: 'configure',
    help: 'configure',
    insights: 'view',
    reliability: 'view',
    incidents: 'view',
    assistant: 'operate',
  }),
  SUPPORT: every('none', {
    help: 'operate',
    incidents: 'operate',
    reliability: 'view',
    notifications: 'view',
    dashboards: 'view',
    insights: 'view',
    assistant: 'operate',
    bots: 'operate',
    onprem: 'view',
  }),
  VIEWER: every('view', { environments: 'none', secrets: 'none', bots: 'none' }),
};

export function isArea(value: unknown): value is Area {
  return typeof value === 'string' && (AREAS as readonly string[]).includes(value);
}

export function isLevel(value: unknown): value is Level {
  return typeof value === 'string' && (LEVELS as readonly string[]).includes(value);
}

export function isEditableRole(value: unknown): value is EditableRole {
  return typeof value === 'string' && (EDITABLE_ROLES as readonly string[]).includes(value);
}

export function parseClaims(value: unknown): ClaimOverrides {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: ClaimOverrides = {};
  for (const [area, level] of Object.entries(value)) if (isArea(area) && isLevel(level)) out[area] = level;
  return out;
}

export type RoleTemplates = Partial<Record<Role, ClaimOverrides>>;

export function roleClaims(role: Role, templates: RoleTemplates): Claims {
  if (!isEditableRole(role)) return DEFAULT_CLAIMS[role];
  return { ...DEFAULT_CLAIMS[role], ...(templates[role] ?? {}) };
}

export function claimsOf(role: Role, templates: RoleTemplates, overrides: ClaimOverrides | null | undefined, home: Role = role): Claims {
  const base = roleClaims(role, templates);
  if (FIXED_ROLES.includes(role) || !overrides) return base;
  if (home === role) return { ...base, ...overrides };
  const origin = roleClaims(home, templates);
  const out: Claims = { ...base };
  for (const [area, level] of Object.entries(overrides) as [Area, Level][]) {
    const raised = RANK[level] >= RANK[origin[area]];
    if (raised ? RANK[level] > RANK[base[area]] : RANK[level] < RANK[base[area]]) out[area] = level;
  }
  return out;
}

export interface Access {
  role: Role;
  claims: Claims;
}

export function permits(access: { claims: Claims }, area: Area, permission: AreaPermission): boolean {
  return RANK[access.claims[area] ?? 'none'] >= NEEDS[permission];
}

export function levelAtLeast(level: Level, wanted: Level): boolean {
  return RANK[level] >= RANK[wanted];
}

export function areasAbove(actor: Claims, wanted: Claims, baselines: readonly Claims[]): Area[] {
  return AREAS.filter((area) => RANK[wanted[area]] > RANK[actor[area]] && baselines.every((base) => RANK[wanted[area]] > RANK[base[area]]));
}

export interface ClaimChange {
  area: Area;
  from: Level;
  to: Level;
  raised: boolean;
}

export function claimChanges(before: Claims, after: Claims): ClaimChange[] {
  return AREAS.flatMap((area) => (before[area] === after[area] ? [] : [{ area, from: before[area], to: after[area], raised: RANK[after[area]] > RANK[before[area]] }]));
}

export function visibleAreas(access: Access, areas: readonly Area[] = PROJECT_AREAS): Area[] {
  return areas.filter((area) => permits(access, area, 'view'));
}

export function overridesAgainst(role: Role, templates: RoleTemplates, wanted: Claims): ClaimOverrides {
  const base = roleClaims(role, templates);
  const out: ClaimOverrides = {};
  for (const area of AREAS) if (wanted[area] !== base[area]) out[area] = wanted[area];
  return out;
}

export const SEGMENT_AREAS: Record<string, Area> = {
  '': 'resources',
  dashboards: 'dashboards',
  resources: 'resources',
  topology: 'resources',
  insights: 'insights',
  reliability: 'reliability',
  traces: 'resources',
  incidents: 'incidents',
  notifications: 'notifications',
  assistant: 'assistant',
  help: 'help',
  delivery: 'delivery',
  planning: 'planning',
  costs: 'costs',
  flows: 'flows',
  backups: 'backups',
  environments: 'environments',
  onprem: 'onprem',
  tests: 'tests',
  security: 'security',
  settings: 'settings',
};

const SHARED_SEGMENTS: Record<string, readonly Area[]> = { environments: ['environments', 'secrets'] };

export function areaOfSegment(segment: string): Area {
  return SEGMENT_AREAS[segment] ?? 'resources';
}

export function areasOfSegment(segment: string): readonly Area[] {
  return SHARED_SEGMENTS[segment] ?? [areaOfSegment(segment)];
}
