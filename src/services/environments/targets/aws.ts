import type { FoundValue, PlacedValue } from '@/core/environments/clouds';
import { ecsSource, ecsValues, withEcsValues } from '@/core/environments/clouds';
import { awsStoreSchema, ecsTargetSchema, lambdaTargetSchema } from '@/core/environments/model';
import { arnName } from '@/core/aws/places';
import { lambdaName } from '@/core/aws/lambda';
import type { HostTarget } from '@/core/hosts/target';
import { ecsService, placeOf as awsPlace, registerTask, releaseEcs, taskDefinition } from '@/services/aws/ecs';
import { ecsSchedules } from '@/services/aws/ecs-tasks';
import { lambdaAliases, lambdaFunction, pointLambdaAlias, publishLambda, setLambdaVariables, waitForLambda } from '@/services/aws/lambda';
import { reachable } from '@/services/hosts/access';
import type { ResourceRecord } from '@/services/resources/repo';
import { awsStore } from '../cloud-stores';
import { EnvError } from '../errors';
import { printOf } from '../prints';
import type { OutValue, RemoteValue, TargetAdapter, TargetRow } from './types';

type EcsPlace = Extract<HostTarget, { type: 'aws_ecs' | 'aws_ecs_task' }>;

async function hostFor<T extends HostTarget['type']>(row: TargetRow, types: readonly T[]): Promise<{ credentialId: string | null; host: Extract<HostTarget, { type: T }> }> {
  if (!row.resource) throw new EnvError('env.error.resource');
  const { host, credentialId } = await reachable(row.resource as unknown as ResourceRecord);
  if (!(types as readonly string[]).includes(host.type)) throw new EnvError('env.error.resource');
  return { credentialId, host: host as Extract<HostTarget, { type: T }> };
}

/** What a container has now, in the shape the plan compares. A mode without references cannot tell a secret from a setting. */
export function remoteValues(found: readonly FoundValue[], plain: boolean): RemoteValue[] {
  return found.map((item) =>
    item.source === null
      ? { name: item.name, kind: plain ? null : ('variable' as const), value: item.value, print: printOf(item.value ?? ''), updatedAt: null }
      : { name: item.name, kind: 'secret' as const, value: null, print: null, updatedAt: null, reference: item.source },
  );
}

async function currentTask(credentialId: string | null, host: EcsPlace) {
  const place = awsPlace(credentialId, host);
  const name = host.type === 'aws_ecs' ? (await ecsService(place, host)).taskDefinition : host.name;
  return taskDefinition(place, name ?? '');
}

const inAws = (item: OutValue): boolean => /^arn:[^:]+:(?:secretsmanager|ssm):/.test(item.reference ?? '');

async function sourcesFor(row: TargetRow, credentialId: string | null, host: EcsPlace, secrets: readonly OutValue[]): Promise<Map<string, string>> {
  const ready = new Map(secrets.filter(inAws).map((item) => [item.name, ecsSource(item.reference!)]));
  const rest = secrets.filter((item) => !inAws(item));
  if (!rest.length) return ready;
  const store = awsStore(credentialId, awsStoreSchema.parse({ service: 'secretsmanager', region: host.region, prefix: `${row.environment.project.slug}/` }));
  const written = await store.write(row.environment.key, rest.map((item) => ({ key: item.name, value: item.value })));
  return new Map([...ready, ...written]);
}

export const ecsEnvTarget: TargetAdapter = {
  async read(row) {
    const { credentialId, host } = await hostFor(row, ['aws_ecs', 'aws_ecs_task']);
    const config = ecsTargetSchema.parse(row.config);
    const found = ecsValues((await currentTask(credentialId, host)).definition, config.container);
    if (!found) throw new EnvError('env.error.container');
    return { exists: true, warnings: [], values: remoteValues(found, config.secretMode === 'plain') };
  },

  async apply(row, input) {
    const { credentialId, host } = await hostFor(row, ['aws_ecs', 'aws_ecs_task']);
    const config = ecsTargetSchema.parse(row.config);
    const secrets = config.secretMode === 'reference' ? input.set.filter((item) => item.kind === 'secret') : [];
    const remove = input.remove.map((item) => item.name);
    const { definition } = await currentTask(credentialId, host);
    const placed = (sources: ReadonlyMap<string, string>): PlacedValue[] => input.set.map((item) => ({ name: item.name, value: item.value, source: sources.get(item.name) }));
    const warnings = secrets.length ? ['env.warning.ecsSecretAccess'] : [];
    if (host.type === 'aws_ecs_task') {
      const schedules = await ecsSchedules(credentialId, host).catch(() => []);
      if (schedules.some((item) => /:\d+$/.test(item.target?.taskDefinition ?? ''))) warnings.push('env.warning.ecsPinned');
    }
    if (input.dryRun) {
      withEcsValues(definition, config.container, placed(new Map()), remove);
      return { detail: { validated: true, from: arnName(definition.taskDefinitionArn) }, warnings: secrets.some((item) => !inAws(item)) ? ['env.warning.secretsManager', ...warnings] : warnings };
    }
    const sources = await sourcesFor(row, credentialId, host, secrets);
    const change = (from: typeof definition) => withEcsValues(from, config.container, placed(sources), remove);
    const revision = host.type === 'aws_ecs' ? (await releaseEcs(credentialId, host, change)).taskDefinition : await registerTask(credentialId, host, change);
    return { detail: { revision: arnName(revision), name: host.name }, warnings: warnings.filter((key) => key === 'env.warning.ecsPinned'), references: sources };
  },
};

const VARIABLES_BYTES = 4096;

export const lambdaEnvTarget: TargetAdapter = {
  async read(row) {
    const { credentialId, host } = await hostFor(row, ['aws_lambda']);
    const { Configuration: current } = await lambdaFunction(awsPlace(credentialId, host), { name: lambdaName(host.name).name });
    const values = Object.entries(current?.Environment?.Variables ?? {});
    return { exists: true, warnings: [], values: values.map(([name, value]) => ({ name, kind: null, value, print: printOf(value), updatedAt: null })) };
  },

  async apply(row, input) {
    const { credentialId, host } = await hostFor(row, ['aws_lambda']);
    const { moveAlias } = lambdaTargetSchema.parse(row.config);
    const place = awsPlace(credentialId, host);
    const { name, qualifier } = lambdaName(host.name);
    const { Configuration: current = {} } = await lambdaFunction(place, { name });
    const gone = new Set(input.remove.map((item) => item.name));
    const variables = { ...Object.fromEntries(Object.entries(current.Environment?.Variables ?? {}).filter(([key]) => !gone.has(key))), ...Object.fromEntries(input.set.map((item) => [item.name, item.value])) };
    if (Buffer.byteLength(JSON.stringify(variables)) > VARIABLES_BYTES) throw new EnvError('env.error.lambdaSize');
    const alias = qualifier ? (await lambdaAliases(place, name)).find((item) => item.Name === qualifier) : undefined;
    const warnings = [...(input.set.some((item) => item.kind === 'secret') ? ['env.warning.lambdaPlain'] : []), ...(qualifier && !(alias && moveAlias) ? ['env.warning.lambdaVersion'] : [])];
    if (input.dryRun) return { detail: { validated: true, function: name }, warnings };
    await setLambdaVariables(place, name, variables, current.RevisionId);
    await waitForLambda(place, name);
    if (!alias || !moveAlias) return { detail: { function: name }, warnings: warnings.filter((key) => key === 'env.warning.lambdaVersion') };
    const version = (await publishLambda(place, name, `Settings of ${row.environment.name}`)).Version;
    if (version) await pointLambdaAlias(place, name, alias, version);
    return { detail: { function: name, version: version ?? null, alias: alias.Name ?? null }, warnings: [] };
  },
};
