import type { LambdaConfiguration, LambdaFunction } from '@/core/aws/lambda';
import { lambdaName, lambdaPlatform } from '@/core/aws/lambda';
import type { AwsTarget } from '@/core/resources/kinds';
import type { PlatformInfo } from '@/core/workers/derive';
import { memoryBytes } from '@/core/workers/quantity';
import { cachedFor } from '@/services/platforms/cached';
import type { AwsPlace } from './client';
import { awsPages, awsRest } from './client';
import { placeOf } from './ecs';
import type { AwsMetric } from './metrics';
import { AWS_METRICS_TTL_MS, awsLatest } from './metrics';

const VERSION = '/2015-03-31/functions';
const pathOf = (name: string): string => `${VERSION}/${encodeURIComponent(name)}`;

export async function lambdaFunction(place: AwsPlace, target: Pick<AwsTarget, 'name'>): Promise<LambdaFunction> {
  const { name, qualifier } = lambdaName(target.name);
  return awsRest<LambdaFunction>(place, { host: 'lambda', path: pathOf(name), query: { Qualifier: qualifier ?? undefined } });
}

interface Provisioned {
  FunctionArn?: string;
  RequestedProvisionedConcurrentExecutions?: number;
  AvailableProvisionedConcurrentExecutions?: number;
  Status?: string;
}

async function provisionedOf(place: AwsPlace, name: string, qualifier: string | null): Promise<number> {
  const found = await awsRest<{ ProvisionedConcurrencyConfigs?: Provisioned[] }>(place, { host: 'lambda', path: `/2019-09-30/functions/${encodeURIComponent(name)}/provisioned-concurrency`, query: { List: 'ALL' } });
  return (found.ProvisionedConcurrencyConfigs ?? []).filter((item) => !qualifier || item.FunctionArn?.endsWith(`:${qualifier}`)).reduce((total, item) => total + (item.RequestedProvisionedConcurrentExecutions ?? 0), 0);
}

interface LambdaUrl {
  FunctionUrl?: string;
  FunctionArn?: string;
  AuthType?: string;
}

export async function lambdaUrls(place: AwsPlace, target: Pick<AwsTarget, 'name'>): Promise<LambdaUrl[]> {
  const { name } = lambdaName(target.name);
  return (await awsRest<{ FunctionUrlConfigs?: LambdaUrl[] }>(place, { host: 'lambda', path: `/2021-10-31/functions/${encodeURIComponent(name)}/urls` })).FunctionUrlConfigs ?? [];
}

async function urlOf(place: AwsPlace, name: string, qualifier: string | null): Promise<string | null> {
  const all = await lambdaUrls(place, { name });
  return (all.find((item) => item.FunctionArn?.endsWith(`:${qualifier}`)) ?? all.find((item) => item.FunctionArn?.endsWith(`:${name}`)) ?? all[0])?.FunctionUrl ?? null;
}

/** The dimensions CloudWatch keeps for a function, or for one alias or version of it. */
export function lambdaDims(target: Pick<AwsTarget, 'name'>): Record<string, string> {
  const { name, qualifier } = lambdaName(target.name);
  return qualifier ? { FunctionName: name, Resource: `${name}:${qualifier}` } : { FunctionName: name };
}

export async function lambdaInfo(credentialId: string | null, target: AwsTarget): Promise<PlatformInfo> {
  const place = placeOf(credentialId, target);
  const { name, qualifier } = lambdaName(target.name);
  const concurrent: AwsMetric = { namespace: 'AWS/Lambda', name: 'ConcurrentExecutions', stat: 'Maximum', dims: lambdaDims(target) };
  const [found, provisioned, usage, url] = await Promise.all([
    lambdaFunction(place, target),
    cachedFor(`aws:lambda:provisioned:${credentialId}:${place.region}:${target.name}`, 5 * 60_000, () => provisionedOf(place, name, qualifier)).catch(() => null),
    cachedFor(`aws:lambda:usage:${credentialId}:${place.region}:${target.name}`, AWS_METRICS_TTL_MS, () => awsLatest(place, { concurrent })).catch(() => null),
    cachedFor(`aws:lambda:url:${credentialId}:${place.region}:${target.name}`, 60 * 60_000, () => urlOf(place, name, qualifier)).catch(() => null),
  ]);
  return lambdaPlatform({ function: found, provisioned, concurrent: usage ? (usage.concurrent ?? 0) : null, url });
}

const MIB = 1024 ** 2;
const LAMBDA_MEMORY = { least: 128, most: 10_240 };

/** Memory is the size of a function; its share of a processor follows it. The new size counts for `$LATEST`, and an alias keeps the version it has. */
export async function setLambdaMemory(credentialId: string | null, target: AwsTarget, shape: { memory: string }): Promise<{ field: string; previous: Record<string, string>; now: Record<string, string>; unchanged?: true }> {
  const bytes = memoryBytes(shape.memory);
  const size = bytes === null ? null : Math.round(bytes / MIB);
  if (size === null || size < LAMBDA_MEMORY.least || size > LAMBDA_MEMORY.most) throw new Error(`A Lambda function has between ${LAMBDA_MEMORY.least} and ${LAMBDA_MEMORY.most} MB of memory.`);
  const place = placeOf(credentialId, target);
  const { name } = lambdaName(target.name);
  const before = await awsRest<LambdaConfiguration>(place, { host: 'lambda', path: `${pathOf(name)}/configuration` });
  const sizes = { previous: { memory: `${before.MemorySize ?? '—'}` }, now: { memory: `${size}` } };
  if (before.MemorySize === size) return { field: 'MemorySize', ...sizes, unchanged: true };
  await awsRest(place, { host: 'lambda', method: 'PUT', path: `${pathOf(name)}/configuration`, body: { MemorySize: size, RevisionId: before.RevisionId } });
  return { field: 'MemorySize', ...sizes };
}

export interface LambdaAlias {
  AliasArn?: string;
  Name?: string;
  FunctionVersion?: string;
  Description?: string;
  RoutingConfig?: { AdditionalVersionWeights?: Record<string, number> };
  RevisionId?: string;
}

export async function lambdaVersions(place: AwsPlace, name: string, most = 200): Promise<LambdaConfiguration[]> {
  const found = await awsPages(
    (Marker) => awsRest<{ Versions?: LambdaConfiguration[]; NextMarker?: string }>(place, { host: 'lambda', path: `${pathOf(name)}/versions`, query: { Marker, MaxItems: '50' } }),
    (page) => page.Versions,
    (page) => page.NextMarker,
    most * 5,
  );
  return found.reverse().slice(0, most);
}

export async function lambdaAliases(place: AwsPlace, name: string): Promise<LambdaAlias[]> {
  return awsPages(
    (Marker) => awsRest<{ Aliases?: LambdaAlias[]; NextMarker?: string }>(place, { host: 'lambda', path: `${pathOf(name)}/aliases`, query: { Marker, MaxItems: '50' } }),
    (page) => page.Aliases,
    (page) => page.NextMarker,
    200,
  );
}

/** Point an alias at a version, optionally with a part of the calls at a second one. */
export async function pointLambdaAlias(place: AwsPlace, name: string, alias: LambdaAlias, version: string, second?: { version: string; share: number }): Promise<LambdaAlias> {
  return awsRest<LambdaAlias>(place, {
    host: 'lambda',
    method: 'PUT',
    path: `${pathOf(name)}/aliases/${encodeURIComponent(alias.Name ?? '')}`,
    body: { FunctionVersion: version, RoutingConfig: { AdditionalVersionWeights: second && second.share > 0 ? { [second.version]: second.share } : {} }, RevisionId: alias.RevisionId },
  });
}

export async function publishLambda(place: AwsPlace, name: string, description: string): Promise<LambdaConfiguration> {
  return awsRest<LambdaConfiguration>(place, { host: 'lambda', method: 'POST', path: `${pathOf(name)}/versions`, body: { Description: description.slice(0, 256) } });
}

export async function setLambdaImage(place: AwsPlace, name: string, image: string, dryRun: boolean): Promise<LambdaConfiguration> {
  return awsRest<LambdaConfiguration>(place, { host: 'lambda', method: 'PUT', path: `${pathOf(name)}/code`, body: { ImageUri: image, DryRun: dryRun } });
}

export async function setLambdaVariables(place: AwsPlace, name: string, variables: Record<string, string>, revision: string | undefined): Promise<LambdaConfiguration> {
  return awsRest<LambdaConfiguration>(place, { host: 'lambda', method: 'PUT', path: `${pathOf(name)}/configuration`, body: { Environment: { Variables: variables }, RevisionId: revision } });
}

const SETTLE_MS = 1_500;
const SETTLE_TURNS = 40;

/** A function takes no second change while the first one is carried out. */
export async function waitForLambda(place: AwsPlace, name: string): Promise<LambdaConfiguration> {
  for (let turn = 0; ; turn += 1) {
    const { Configuration: now = {} } = await lambdaFunction(place, { name });
    if (now.LastUpdateStatus === 'Failed') throw new Error(`The change of the function failed: ${now.LastUpdateStatusReason ?? 'AWS gives no reason'}`);
    if (now.LastUpdateStatus !== 'InProgress' && now.State !== 'Pending') return now;
    if (turn >= SETTLE_TURNS) throw new Error('The function has been changing for over a minute; look at it again in a moment.');
    await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
  }
}
