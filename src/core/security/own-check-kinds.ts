import { ASSERT_OPS } from '../checks/model';
import type { MemberKind } from '../resources/kinds';
import type { ScanArea } from './checks';
import { ownCheckKey } from './results';

export const OWN_CHECK_KINDS = ['http', 'template', 'sql', 'redis', 'container', 'config', 'port', 'dns'] as const;
export type OwnCheckKind = (typeof OWN_CHECK_KINDS)[number];

const SITES = ['webapp', 'proxy', 'api', 'zitadel', 'endpoint'] as const;
const STORES = ['postgres', 'redis', 'clickhouse', 'nats'] as const;

export const OWN_CHECK_PLACES: Record<OwnCheckKind, readonly MemberKind[] | 'project'> = {
  http: [...SITES, 'nats'],
  template: SITES,
  sql: ['postgres', 'clickhouse'],
  redis: ['redis'],
  container: [...STORES, 'worker', 'api', 'webapp', 'proxy', 'zitadel'],
  config: ['proxy'],
  port: [...STORES, ...SITES],
  dns: 'project',
};

/** The area a new check most likely belongs to, until someone picks another one. */
export const OWN_CHECK_AREA: Record<OwnCheckKind, ScanArea> = { http: 'web', template: 'web', sql: 'access', redis: 'configuration', container: 'configuration', config: 'configuration', port: 'exposure', dns: 'configuration' };

export const OWN_CHECKS_MOST = 200;
export const OWN_TRIAL_MOST = 10;
export const HOLDS = ['all', 'any', 'none'] as const;
export type Holds = (typeof HOLDS)[number];
export const VALUE_OPS = ASSERT_OPS;

const TARGETS: Partial<Record<OwnCheckKind, readonly string[]>> = { http: ['status', 'latency', 'body', 'json', 'header', 'certDays'], dns: ['answers', 'count'] };
export const conditionTargets = (kind: OwnCheckKind): readonly string[] => TARGETS[kind] ?? [];

interface Placed {
  kind: OwnCheckKind;
  resourceIds: readonly string[];
}

export function ownCheckFits(check: Placed, resource: { id: string; kind: MemberKind }): boolean {
  const places = OWN_CHECK_PLACES[check.kind];
  return places !== 'project' && places.includes(resource.kind) && (!check.resourceIds.length || check.resourceIds.includes(resource.id));
}

export const isProjectCheck = (check: Pick<Placed, 'kind'>) => OWN_CHECK_PLACES[check.kind] === 'project';

export interface OwnScope {
  areas: readonly ScanArea[];
  off: readonly string[];
}

export function ownChecksIn<C extends { id: string; area: ScanArea; enabled: boolean }>(checks: readonly C[], scope: OwnScope): C[] {
  return checks.filter((check) => check.enabled && (!scope.areas.length || scope.areas.includes(check.area)) && !scope.off.includes(ownCheckKey(check.id)));
}
