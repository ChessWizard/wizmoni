import type { Feature } from './features';
import { FEATURES, FEATURE_KEYS, areaOf, isFeature, pathOf } from './features';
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
  'sdk',
  'products',
] as const;
export type Area = (typeof AREAS)[number];

export const CONSOLE_AREAS: readonly Area[] = ['bots', 'sdk', 'products'];
export const PROJECT_AREAS: readonly Area[] = AREAS.filter((area) => !CONSOLE_AREAS.includes(area));

export const LEVELS = ['none', 'view', 'operate', 'configure'] as const;
export type Level = (typeof LEVELS)[number];
export type AreaPermission = 'view' | 'operate' | 'configure';

export const SWITCHES = ['on', 'off'] as const;
export type Switch = (typeof SWITCHES)[number];
export type Switches = Partial<Record<Feature, Switch>>;

export type Claims = Record<Area, Level> & Switches;
export type ClaimOverrides = Partial<Record<Area, Level>> & Switches;

export const AREA_GROUPS = [
  { id: 'observe', areas: ['resources', 'dashboards', 'insights', 'reliability'] },
  { id: 'respond', areas: ['incidents', 'notifications', 'assistant', 'help'] },
  { id: 'operate', areas: ['delivery', 'planning', 'costs', 'flows', 'backups', 'onprem'] },
  { id: 'environments', areas: ['environments', 'secrets'] },
  { id: 'govern', areas: ['tests', 'security', 'settings', 'bots', 'sdk', 'products'] },
] as const satisfies readonly { id: string; areas: readonly Area[] }[];

export const FIXED_ROLES: readonly Role[] = ['OWNER'];
export const EDITABLE_ROLES = ['DEVELOPER', 'EDITOR', 'SUPPORT', 'VIEWER'] as const satisfies readonly Role[];
export type EditableRole = (typeof EDITABLE_ROLES)[number];

const RANK: Record<Level, number> = { none: -1, view: 0, operate: 1, configure: 2 };
const NEEDS: Record<AreaPermission, number> = { view: 0, operate: 1, configure: 2 };

function every(level: Level, rest: ClaimOverrides = {}): Claims {
  return { ...(Object.fromEntries(AREAS.map((area) => [area, level])) as Record<Area, Level>), ...rest } as Claims;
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
    'tests.loadTests.manage': 'off',
    'tests.chaos.run': 'off',
    'tests.chaos.manage': 'off',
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

export function isSwitch(value: unknown): value is Switch {
  return value === 'on' || value === 'off';
}

export function parseClaims(value: unknown): ClaimOverrides {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: ClaimOverrides = {};
  for (const [key, setting] of Object.entries(value)) {
    if (isArea(key) && isLevel(setting)) out[key] = setting;
    else if (isFeature(key) && isSwitch(setting)) out[key] = setting;
  }
  return out;
}

export function claimsFrom(value: unknown): Claims | null {
  const parsed = parseClaims(value);
  return AREAS.every((area) => parsed[area] !== undefined) ? (parsed as Claims) : null;
}

export const FULL_CLAIMS: Claims = every('configure');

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
  for (const area of AREAS) {
    const level = overrides[area];
    if (level === undefined) continue;
    const raised = RANK[level] >= RANK[origin[area]];
    if (raised ? RANK[level] > RANK[base[area]] : RANK[level] < RANK[base[area]]) out[area] = level;
  }
  for (const feature of FEATURE_KEYS) if (overrides[feature]) out[feature] = overrides[feature];
  return out;
}

export function limited(claims: Claims, limits: ClaimOverrides): Claims {
  const out: Claims = { ...claims };
  for (const area of AREAS) {
    const most = limits[area];
    if (most !== undefined && RANK[most] < RANK[out[area]]) out[area] = most;
  }
  for (const feature of FEATURE_KEYS) {
    const most = limits[areaOf(feature)];
    const asked = limits[feature] ?? (most !== undefined && NEEDS[FEATURES[feature]] > RANK[most] ? 'off' : null);
    if (asked === 'off') out[feature] = 'off';
    else if (asked === 'on' && switchedOn(claims, feature)) out[feature] = 'on';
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

export function byLevel(claims: Claims, feature: Feature): boolean {
  return RANK[claims[areaOf(feature)] ?? 'none'] >= NEEDS[FEATURES[feature]];
}

export function switchedOn(claims: Claims, feature: Feature): boolean {
  const set = claims[feature];
  return set ? set === 'on' : byLevel(claims, feature);
}

export function allows(access: { claims: Claims }, feature: Feature): boolean {
  return permits(access, areaOf(feature), 'view') && pathOf(feature).every((key) => switchedOn(access.claims, key));
}

export function shutBy(overrides: ClaimOverrides, key: Area | Feature): boolean {
  if (isArea(key)) return overrides[key] === 'none';
  return overrides[areaOf(key)] === 'none' || pathOf(key).some((step) => overrides[step] === 'off');
}

export function openFeatures(access: { claims: Claims }): Feature[] {
  return FEATURE_KEYS.filter((feature) => allows(access, feature));
}

export function closedFeatures(access: { claims: Claims }): Feature[] {
  return FEATURE_KEYS.filter((feature) => !allows(access, feature));
}

export function areasAbove(actor: Claims, wanted: Claims, baselines: readonly Claims[]): Area[] {
  return AREAS.filter((area) => RANK[wanted[area]] > RANK[actor[area]] && baselines.every((base) => RANK[wanted[area]] > RANK[base[area]]));
}

export function featuresAbove(actor: Claims, wanted: Claims, baselines: readonly Claims[]): Feature[] {
  return FEATURE_KEYS.filter((feature) => allows({ claims: wanted }, feature) && !allows({ claims: actor }, feature) && baselines.every((base) => !allows({ claims: base }, feature)));
}

export function givesTooMuch(actor: Claims, wanted: Claims, baselines: readonly Claims[]): boolean {
  return areasAbove(actor, wanted, baselines).length > 0 || featuresAbove(actor, wanted, baselines).length > 0;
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

export interface FeatureChange {
  feature: Feature;
  open: boolean;
}

export function featureChanges(before: Claims, after: Claims): FeatureChange[] {
  return FEATURE_KEYS.flatMap((feature) => {
    if (before[feature] === after[feature]) return [];
    const open = switchedOn(after, feature);
    return switchedOn(before, feature) === open ? [] : [{ feature, open }];
  });
}

export function visibleAreas(access: Access, areas: readonly Area[] = PROJECT_AREAS): Area[] {
  return areas.filter((area) => permits(access, area, 'view'));
}

export function overridesAgainst(role: Role, templates: RoleTemplates, wanted: Claims): ClaimOverrides {
  return overridesOn(roleClaims(role, templates), wanted);
}

export function overridesOn(base: Claims, wanted: Claims): ClaimOverrides {
  const out: ClaimOverrides = {};
  for (const area of AREAS) if (wanted[area] !== base[area]) out[area] = wanted[area];
  for (const feature of FEATURE_KEYS) {
    const level: Switch = byLevel(wanted, feature) ? 'on' : 'off';
    const asked = wanted[feature] ?? level;
    if (asked !== (base[feature] ?? level)) out[feature] = asked;
  }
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

export const SEGMENT_FEATURES: Partial<Record<string, Feature>> = { topology: 'resources.topology', traces: 'resources.traces' };

export function opensSegment(access: { claims: Claims }, segment: string): boolean {
  const feature = SEGMENT_FEATURES[segment];
  return areasOfSegment(segment).some((area) => permits(access, area, 'view')) && (!feature || allows(access, feature));
}

export function openSegments(access: { claims: Claims }): string[] {
  return Object.keys(SEGMENT_AREAS).filter((segment) => opensSegment(access, segment));
}
