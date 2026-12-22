import type { RunContainerLike, RunEnvVar } from '@/core/environments/places';
import { runContainerIndex, withRunEnv } from '@/core/environments/places';
import { cloudRunTargetSchema, gcpStoreSchema } from '@/core/environments/model';
import { gcpFetch } from '@/services/gcp/auth';
import { jobPath } from '@/services/gcp/jobs';
import type { CloudRunTarget } from '@/services/gcp/run';
import { cloudRunPath, cloudRunResource } from '@/services/gcp/run';
import { reachable } from '@/services/hosts/access';
import type { ResourceRecord } from '@/services/resources/repo';
import { EnvError } from '../errors';
import { printOf } from '../prints';
import { gcpStore } from '../stores';
import type { OutValue, TargetAdapter, TargetRow } from './types';

type Template = Record<string, unknown> & { containers?: RunContainerLike[]; template?: Template; revision?: string };
type RunObject = Record<string, unknown> & { template?: Template; etag?: string; traffic?: { type?: string }[] };

interface RunPlace {
  credentialId: string | null;
  run: CloudRunTarget;
  kind: 'service' | 'workerPool' | 'job';
}

async function placeOf(row: TargetRow): Promise<RunPlace> {
  if (!row.resource) throw new EnvError('env.error.resource');
  const target = await reachable(row.resource as unknown as ResourceRecord);
  const { host } = target;
  if (host.type !== 'cloud_run_service' && host.type !== 'cloud_run_worker_pool' && host.type !== 'cloud_run_job') throw new EnvError('env.error.resource');
  return { credentialId: target.credentialId, run: { project: host.project, region: host.region, name: host.name }, kind: host.type === 'cloud_run_job' ? 'job' : host.type === 'cloud_run_worker_pool' ? 'workerPool' : 'service' };
}

function objectOf(place: RunPlace): Promise<RunObject> {
  if (place.kind === 'job') return gcpFetch<RunObject>(place.credentialId, jobPath(place.run), { quotaProject: place.run.project });
  return cloudRunResource(place.credentialId, place.run, place.kind) as Promise<RunObject>;
}

function containersOf(place: RunPlace, object: RunObject): RunContainerLike[] {
  return (place.kind === 'job' ? object.template?.template?.containers : object.template?.containers) ?? [];
}

export function secretReference(secret: string, version: string, project: string): string {
  const parts = secret.split('/');
  const name = parts.length > 1 ? parts[parts.length - 1] : secret;
  const owner = parts.length > 1 ? parts[1] : project;
  return `${owner}/${name}@${version || 'latest'}`;
}

function envVarOf(item: OutValue, reference: string | undefined, home: string): RunEnvVar {
  if (!reference) return { name: item.name, value: item.value };
  const [, project, , name, , version] = reference.split('/');
  return { name: item.name, valueSource: { secretKeyRef: { secret: project === home ? name : `projects/${project}/secrets/${name}`, version } } };
}

async function placeSecrets(row: TargetRow, place: RunPlace, secrets: readonly OutValue[]): Promise<Map<string, string>> {
  const ready = new Map(secrets.flatMap((item) => (item.reference?.startsWith('projects/') ? [[item.name, item.reference] as const] : [])));
  const rest = secrets.filter((item) => !ready.has(item.name));
  if (!rest.length) return ready;
  const store = gcpStore(place.credentialId, gcpStoreSchema.parse({ project: place.run.project, prefix: `${row.environment.project.slug}-` }));
  const written = await store.write(row.environment.key, rest.map((item) => ({ key: item.name, value: item.value })));
  return new Map([...ready, ...written]);
}

async function save(place: RunPlace, object: RunObject, containers: RunContainerLike[], validateOnly: boolean): Promise<string | null> {
  if (place.kind === 'job') {
    const body = { ...object, template: { ...object.template, template: { ...object.template?.template, containers } } };
    const reply = await gcpFetch<{ name?: string }>(place.credentialId, `${jobPath(place.run)}${validateOnly ? '?validateOnly=true' : ''}`, { method: 'PATCH', body, quotaProject: place.run.project, timeoutMs: 60_000 });
    return reply.name ?? null;
  }
  const { revision, ...template } = object.template ?? {};
  void revision;
  const reply = await gcpFetch<{ name?: string }>(place.credentialId, `${cloudRunPath(place.run, place.kind)}?updateMask=template${validateOnly ? '&validateOnly=true' : ''}`, {
    method: 'PATCH',
    body: { template: { ...template, containers }, ...(object.etag ? { etag: object.etag } : {}) },
    quotaProject: place.run.project,
    timeoutMs: 60_000,
  });
  return reply.name ?? null;
}

export const cloudRunEnvTarget: TargetAdapter = {
  async read(row) {
    const place = await placeOf(row);
    const config = cloudRunTargetSchema.parse(row.config);
    const object = await objectOf(place);
    const containers = containersOf(place, object);
    const at = runContainerIndex(containers, config.container);
    if (at === -1) throw new EnvError('env.error.container');
    const pinned = place.kind === 'service' && (object.traffic ?? []).length > 0 && !(object.traffic ?? []).some((item) => item.type === 'TRAFFIC_TARGET_ALLOCATION_TYPE_LATEST');
    return {
      exists: true,
      warnings: pinned ? ['env.warning.pinnedTraffic'] : [],
      values: (containers[at].env ?? []).map((item) => {
        const ref = item.valueSource?.secretKeyRef;
        if (ref) return { name: item.name, kind: 'secret' as const, value: null, print: null, updatedAt: null, reference: secretReference(ref.secret ?? '', ref.version ?? '', place.run.project) };
        const value = item.value ?? '';
        return { name: item.name, kind: config.secretMode === 'plain' ? null : ('variable' as const), value, print: printOf(value), updatedAt: null };
      }),
    };
  },

  async apply(row, input) {
    const place = await placeOf(row);
    const config = cloudRunTargetSchema.parse(row.config);
    const object = await objectOf(place);
    const containers = containersOf(place, object);
    const secrets = config.secretMode === 'reference' ? input.set.filter((item) => item.kind === 'secret') : [];
    const remove = input.remove.map((item) => item.name);
    if (input.dryRun) {
      const ready = secrets.every((item) => item.reference?.startsWith('projects/'));
      if (!ready) return { detail: { validated: false, kind: place.kind }, warnings: ['env.warning.secretManager'] };
      const set = input.set.map((item) => envVarOf(item, secrets.includes(item) ? (item.reference ?? undefined) : undefined, place.run.project));
      await save(place, object, withRunEnv(containers, config.container, set, remove), true);
      return { detail: { validated: true, kind: place.kind }, warnings: secrets.length ? ['env.warning.secretAccess'] : [] };
    }
    const references = await placeSecrets(row, place, secrets);
    const set = input.set.map((item) => envVarOf(item, references.get(item.name), place.run.project));
    const operation = await save(place, object, withRunEnv(containers, config.container, set, remove), false);
    return {
      detail: { operation, kind: place.kind, service: place.run.name },
      warnings: [],
      references: new Map(
        [...references].map(([name, reference]) => {
          const [, project, , secret, , version] = reference.split('/');
          return [name, secretReference(`projects/${project}/secrets/${secret}`, version, place.run.project)];
        }),
      ),
    };
  },
};
