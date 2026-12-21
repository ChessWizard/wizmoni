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
  'tests',
  'security',
  'settings',
  'bots',
] as const;
export type Area = (typeof AREAS)[number];

export const CONSOLE_AREAS: readonly Area[] = ['bots'];
export const PROJECT_AREAS: readonly Area[] = AREAS.filter((area) => !CONSOLE_AREAS.includes(area));

export const LEVELS = ['none', 'view', 'operate', 'configure'] as const;
export type Level = (typeof LEVELS)[number];
export type AreaPermission = 'view' | 'operate' | 'configure';

export type Claims = Record<Area, Level>;
export type ClaimOverrides = Partial<Record<Area, Level>>;

export const FIXED_ROLES: readonly Role[] = ['OWNER', 'ADMIN'];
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
  }),
  VIEWER: every('view', { bots: 'none' }),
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
  if (FIXED_ROLES.includes(role)) return DEFAULT_CLAIMS[role];
  return { ...DEFAULT_CLAIMS[role], ...(templates[role] ?? {}) };
}

export function claimsOf(role: Role, templates: RoleTemplates, overrides: ClaimOverrides | null | undefined): Claims {
  const base = roleClaims(role, templates);
  if (FIXED_ROLES.includes(role) || !overrides) return base;
  return { ...base, ...overrides };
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
  tests: 'tests',
  security: 'security',
  settings: 'settings',
};

export function areaOfSegment(segment: string): Area {
  return SEGMENT_AREAS[segment] ?? 'resources';
}
