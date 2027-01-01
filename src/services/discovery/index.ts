import type { FoundFields, FoundThing } from '@/core/discovery/model';
import { draftOfThing, kindsFor, targetKey } from '@/core/discovery/model';
import { hostOf } from '@/core/hosts/target';
import type { LookSource } from '@/core/discovery/model';
import { lookSourceOf } from '@/core/discovery/model';
import { draftName } from '@/core/remote/drafts';
import type { ResourceKind } from '@/core/resources/kinds';
import { configSchemaFor, isResourceKind } from '@/core/resources/kinds';
import { prisma } from '@/services/db/client';
import { cachedFor, forgetReads } from '@/services/platforms/cached';
import { createResource } from '@/services/resources/repo';
import { lookInAws } from './aws';
import { lookInAzure } from './azure';
import { lookInDocker } from './docker';
import { lookInGoogle } from './gcp';
import { lookInKubernetes } from './kubernetes';
import type { Look } from './look';

const KEPT_MS = 15 * 60_000;

interface Meta {
  project?: string | null;
  quotaProject?: string | null;
  aws?: { region?: string };
  azure?: { subscription?: string };
  docker?: { mode?: string; host?: string; socketPath?: string };
  kubernetes?: { apiUrl?: string };
}

interface Connection {
  id: string;
  name: string;
  source: LookSource;
  /** The project, region, subscription or namespace that is looked in when none is entered. */
  place: string;
  /** The engine or API address, for resources that were set up without the connection. */
  address: string;
}

const CONNECTION = { id: true, name: true, kind: true, meta: true } as const;

function connectionOf(row: { id: string; name: string; kind: string; meta: unknown }): Connection | null {
  const source = lookSourceOf(row.kind);
  if (!source) return null;
  const meta = (row.meta ?? {}) as Meta;
  const place = source === 'gcp' ? (meta.project ?? meta.quotaProject) : source === 'aws' ? meta.aws?.region : source === 'azure' ? meta.azure?.subscription : '';
  const address = source === 'docker' ? (meta.docker?.mode === 'tcp' ? meta.docker.host : meta.docker?.socketPath) : meta.kubernetes?.apiUrl;
  return { id: row.id, name: row.name, source, place: place ?? '', address: address ?? '' };
}

/** The connections of a project that can be looked through. */
export async function lookingConnections(projectId: string): Promise<Pick<Connection, 'id' | 'name' | 'source' | 'place'>[]> {
  const rows = await prisma.credential.findMany({ where: { projectId }, orderBy: { name: 'asc' }, select: CONNECTION });
  return rows.flatMap((row) => {
    const connection = connectionOf(row);
    return connection ? [{ id: connection.id, name: connection.name, source: connection.source, place: connection.place }] : [];
  });
}

async function lookingConnection(projectId: string, credentialId: string): Promise<Connection> {
  const row = await prisma.credential.findFirst({ where: { id: credentialId, projectId }, select: CONNECTION });
  const connection = row ? connectionOf(row) : null;
  if (!connection) throw new Error('discover.error.connection');
  return connection;
}

const LOOKS: Record<LookSource, (credentialId: string, place: string) => Promise<Look>> = { docker: lookInDocker, kubernetes: lookInKubernetes, gcp: lookInGoogle, aws: lookInAws, azure: lookInAzure };

const keyOf = (connection: Connection, place: string): string => `discovery:look:${connection.id}:${place}`;

async function lookOf(connection: Connection, wanted: string, fresh: boolean): Promise<{ look: Look; place: string }> {
  const place = wanted.trim() || connection.place;
  if (!place && connection.source !== 'docker' && connection.source !== 'kubernetes') throw new Error(`discover.error.place.${connection.source}`);
  const key = keyOf(connection, place);
  if (fresh) forgetReads(key);
  return { look: await cachedFor(key, KEPT_MS, () => LOOKS[connection.source](connection.id, place)), place };
}

interface Watched {
  id: string;
  name: string;
}

interface OldPlace {
  docker?: { host?: string; socketPath?: string };
  kubernetes?: { apiUrl?: string };
}

/** Which of the found things the project already has: the same place through the same connection, or through its bare address. */
async function watchedIn(projectId: string, connection: Connection): Promise<Map<string, Watched>> {
  const rows = await prisma.resource.findMany({ where: { projectId }, select: { id: true, name: true, kind: true, config: true, credentialId: true } });
  const out = new Map<string, Watched>();
  for (const { id, name, kind, config, credentialId } of rows) {
    const key = isResourceKind(kind) ? targetKey(hostOf(kind, config)) : null;
    if (!key || out.has(key)) continue;
    const own = config as OldPlace;
    const address = connection.source === 'docker' ? own.docker?.host || own.docker?.socketPath : own.kubernetes?.apiUrl;
    const here = connection.source === 'gcp' || connection.source === 'azure' || credentialId === connection.id || (connection.source !== 'aws' && !credentialId && address === connection.address);
    if (here) out.set(key, { id, name });
  }
  return out;
}

export interface FoundView extends Pick<FoundThing, 'key' | 'name' | 'place' | 'detail' | 'up' | 'kind' | 'address' | 'url' | 'database' | 'username'> {
  type: FoundThing['target']['type'];
  choices: readonly ResourceKind[];
  label: string | null;
  engine: string | null;
  framework: string | null;
  helper: boolean;
  reason: FoundThing['found']['reason'];
  clue: string;
  watched: Watched | null;
}

export interface DiscoveryView {
  source: LookSource;
  place: string;
  things: FoundView[];
  problems: Look['problems'];
}

export async function discover(projectId: string, credentialId: string, wanted: string, fresh = true): Promise<DiscoveryView> {
  const connection = await lookingConnection(projectId, credentialId);
  const [{ look, place }, watched] = await Promise.all([lookOf(connection, wanted, fresh), watchedIn(projectId, connection)]);
  const things = look.things.map(({ found, target, also, ...thing }): FoundView => ({
    ...thing,
    type: target.type,
    choices: kindsFor(target),
    label: found.label,
    engine: found.engine,
    framework: found.framework,
    helper: found.helper,
    reason: found.reason,
    clue: found.clue,
    watched: [thing.key, ...also].map((key) => watched.get(key)).find(Boolean) ?? null,
  }));
  return { source: connection.source, place, things, problems: look.problems };
}

export interface WantedThing {
  key: string;
  kind: ResourceKind;
  name?: string;
  fields?: FoundFields;
}

export interface AddedThings {
  added: { id: string; name: string; kind: ResourceKind }[];
  failed: { name: string; error: string }[];
}

/** Makes resources of found things. What each one is and where comes from the look on the server, not from the browser. */
export async function addFound(projectId: string, credentialId: string, wantedPlace: string, wanted: readonly WantedThing[]): Promise<AddedThings> {
  const connection = await lookingConnection(projectId, credentialId);
  const [{ look }, watched, existing] = await Promise.all([lookOf(connection, wantedPlace, false), watchedIn(projectId, connection), prisma.resource.findMany({ where: { projectId }, select: { name: true } })]);
  const things = new Map(look.things.map((thing) => [thing.key, thing]));
  const taken = new Set(existing.map((resource) => resource.name));
  const out: AddedThings = { added: [], failed: [] };
  for (const { key, kind, name: given, fields } of wanted) {
    const thing = things.get(key);
    if (!thing || [thing.key, ...thing.also].some((item) => watched.has(item))) continue;
    if (!kindsFor(thing.target).includes(kind)) {
      out.failed.push({ name: thing.name, error: 'form.error.invalid' });
      continue;
    }
    const draft = draftOfThing(thing, kind, fields);
    const name = draftName('', given?.trim() || thing.name, taken);
    if (!configSchemaFor(kind).safeParse(draft.config).success) {
      out.failed.push({ name, error: 'discover.error.fields' });
      continue;
    }
    try {
      const resource = await createResource(projectId, { kind, name, config: draft.config, secret: draft.secret, credentialId, intervalSec: draft.intervalSec, enabled: true });
      taken.add(name);
      out.added.push({ id: resource.id, name: resource.name, kind: resource.kind });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      out.failed.push({ name, error: /^(resource|remote)\.error\./.test(message) ? message : 'form.error.save' });
    }
  }
  return out;
}
