import type { ResourceKind, ServerHost } from './kinds';
import { DATABASE_HOSTS, SERVER_HOSTS } from './kinds';

/** The infrastructures a resource can run on, in the order the forms offer them; `none` is a place wizmoni has no way into. */
export const PLACE_IDS = ['gcp', 'aws', 'azure', 'kubernetes', 'docker', 'none'] as const;
export type PlaceId = (typeof PLACE_IDS)[number];

const NOWHERE: readonly string[] = ['none', 'other', 'agent', 'self_managed'];

/** Which infrastructure a platform, a host or a managed store belongs to: `aws_ecs` is on AWS, `cloud_run_job` on Google Cloud. */
export function placeOfType(type: string): PlaceId {
  if (type.startsWith('aws_')) return 'aws';
  if (type.startsWith('azure_')) return 'azure';
  if (type === 'kubernetes' || type === 'docker') return type;
  return NOWHERE.includes(type) ? 'none' : 'gcp';
}

export interface PlaceGroup<T extends string> {
  place: PlaceId;
  types: T[];
}

export function placeGroups<T extends string>(types: readonly T[]): PlaceGroup<T>[] {
  return PLACE_IDS.map((place) => ({ place, types: types.filter((type) => placeOfType(type) === place) })).filter((group) => group.types.length > 0);
}

/** Where a server of a kind can run: only a PostgreSQL can be a managed database. */
export function hostsFor(kind: ResourceKind): readonly ServerHost[] {
  return kind === 'postgres' ? SERVER_HOSTS : SERVER_HOSTS.filter((host) => !(DATABASE_HOSTS as readonly string[]).includes(host));
}
