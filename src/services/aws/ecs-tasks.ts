import type { EcsNetwork, EcsTask, EcsTaskDefinition } from '@/core/aws/ecs';
import { ecsInstance, ecsLimits, ecsRevision, mainContainer } from '@/core/aws/ecs';
import { arnName } from '@/core/aws/places';
import { xmlList, xmlTexts } from '@/core/aws/xml';
import type { CloudSchedule, EcsScheduleTarget } from '@/core/executions/clouds';
import { ecsTaskState, taskFamily } from '@/core/executions/clouds';
import type { RunOverrides } from '@/core/executions/model';
import { omit } from '@/core/objects/omit';
import type { AwsTarget } from '@/core/resources/kinds';
import { inPool } from '@/core/async/pool';
import type { PlatformInfo } from '@/core/workers/derive';
import { EMPTY_PLATFORM } from '@/core/workers/derive';
import { coresText, memoryText, summarizeInstances } from '@/core/workers/instances';
import { cachedFor } from '@/services/platforms/cached';
import type { AwsPlace } from './client';
import { awsJson, awsPages, awsQuery, awsRest } from './client';
import { clusterOf, describeTasks, ecsTasks, placeOf, taskDefinition } from './ecs';

const RUNS_READ = 200;
const RULES_READ = 100;
const SCHEDULES_READ = 500;
const SLOW_MS = 60 * 60_000;

const familyOf = (target: Pick<AwsTarget, 'name'>): string => taskFamily(target.name);
const clockOf = (task: EcsTask): number => task.createdAt ?? 0;

function essentials(definition: EcsTaskDefinition | null): Set<string> {
  return new Set((definition?.containerDefinitions ?? []).filter((item) => item.essential !== false).flatMap((item) => item.name ?? []));
}

/** The tasks of a family that no service keeps running, newest first. ECS forgets one about an hour after it stopped. */
export async function familyTasks(place: AwsPlace, target: AwsTarget): Promise<EcsTask[]> {
  const cluster = clusterOf(target);
  const family = familyOf(target);
  const found = await Promise.all((['RUNNING', 'STOPPED'] as const).map((status) => ecsTasks(place, cluster, { family }, status, RUNS_READ)));
  return found
    .flat()
    .filter((task) => !task.group?.startsWith('service:'))
    .sort((a, b) => clockOf(b) - clockOf(a));
}

export interface EcsRuns {
  definition: EcsTaskDefinition;
  essential: Set<string>;
  tasks: EcsTask[];
}

export async function ecsRuns(credentialId: string | null, target: AwsTarget): Promise<EcsRuns> {
  const place = placeOf(credentialId, target);
  const [{ definition }, tasks] = await Promise.all([taskDefinition(place, target.name), familyTasks(place, target)]);
  return { definition, essential: essentials(definition), tasks };
}

export async function ecsTaskInfo(credentialId: string | null, target: AwsTarget): Promise<PlatformInfo> {
  const { definition, essential, tasks } = await ecsRuns(credentialId, target);
  const limits = ecsLimits(definition);
  const active = tasks.filter((task) => ['running', 'pending'].includes(ecsTaskState(task, essential)));
  const finished = tasks.find((task) => !['running', 'pending'].includes(ecsTaskState(task, essential)));
  const summary = summarizeInstances(active.map((task) => ecsInstance(task, limits, { main: mainContainer(definition)?.name, job: true })));
  const lastState = finished ? ecsTaskState(finished, essential) : null;
  return {
    ...EMPTY_PLATFORM,
    ...summary,
    reachable: true,
    scalingMode: 'JOB',
    ready: lastState ? lastState === 'succeeded' : null,
    restarts: null,
    note: null,
    revision: ecsRevision(definition.taskDefinitionArn),
    image: mainContainer(definition)?.image ?? null,
    cpuLimit: coresText(limits.cores),
    memoryLimit: memoryText(limits.memory),
    job: { lastFinished: finished ? arnName(finished.taskArn) : null, lastState, latest: tasks[0] ? arnName(tasks[0].taskArn) : null },
  };
}

function clusterArn(place: AwsPlace, cluster: string): Promise<string> {
  if (cluster.startsWith('arn:')) return Promise.resolve(cluster);
  return cachedFor(`aws:cluster:${place.credentialId}:${place.region}:${cluster}`, SLOW_MS, async () => {
    const found = await awsJson<{ clusters?: { clusterArn?: string }[] }>(place, 'ecs', 'DescribeClusters', { clusters: [cluster] });
    const arn = found.clusters?.[0]?.clusterArn;
    if (!arn) throw new Error(`There is no ECS cluster "${cluster}".`);
    return arn;
  });
}

interface NetworkInput {
  awsvpcConfiguration?: { Subnets?: string[]; SecurityGroups?: string[]; AssignPublicIp?: string };
}

interface EcsParameters {
  TaskDefinitionArn?: string;
  TaskCount?: number;
  LaunchType?: string;
  NetworkConfiguration?: NetworkInput;
}

function scheduleTarget(parameters: EcsParameters | undefined): EcsScheduleTarget {
  const network = parameters?.NetworkConfiguration?.awsvpcConfiguration;
  return {
    taskDefinition: parameters?.TaskDefinitionArn ?? '',
    count: parameters?.TaskCount ?? null,
    launchType: parameters?.LaunchType ?? null,
    network: network?.Subnets?.length ? { subnets: network.Subnets, securityGroups: network.SecurityGroups ?? [], assignPublicIp: network.AssignPublicIp ?? null } : null,
  };
}

const runs = (parameters: EcsParameters | undefined, family: string | null): boolean => Boolean(parameters && (family === null || taskFamily(parameters.TaskDefinitionArn) === family));

async function ruleSchedules(place: AwsPlace, cluster: string, family: string | null): Promise<CloudSchedule[]> {
  const names = await awsPages(
    (NextToken) => awsJson<{ RuleNames?: string[]; NextToken?: string }>(place, 'events', 'ListRuleNamesByTarget', { TargetArn: cluster, NextToken, Limit: 100 }),
    (page) => page.RuleNames,
    (page) => page.NextToken,
    RULES_READ,
  );
  const found = await inPool(names, 5, async (Name): Promise<CloudSchedule | null> => {
    const { Targets = [] } = await awsJson<{ Targets?: { Arn?: string; EcsParameters?: EcsParameters }[] }>(place, 'events', 'ListTargetsByRule', { Rule: Name });
    const own = Targets.find((item) => item.Arn === cluster && runs(item.EcsParameters, family));
    if (!own) return null;
    const rule = await awsJson<{ ScheduleExpression?: string; State?: string }>(place, 'events', 'DescribeRule', { Name });
    if (!rule.ScheduleExpression) return null;
    return { id: `rule:${Name}`, label: Name, schedule: rule.ScheduleExpression, timeZone: 'UTC', paused: rule.State === 'DISABLED', lastRun: null, nextRun: null, source: 'eventbridge', target: scheduleTarget(own.EcsParameters) };
  });
  return found.flatMap((item) => item ?? []);
}

interface Schedule {
  Name?: string;
  GroupName?: string;
  ScheduleExpression?: string;
  ScheduleExpressionTimezone?: string;
  State?: string;
  Target?: { Arn?: string; Input?: string; EcsParameters?: EcsParameters };
  [field: string]: unknown;
}

const schedulePath = (name: string): string => `/schedules/${encodeURIComponent(name)}`;

async function schedulerSchedules(place: AwsPlace, cluster: string, family: string | null): Promise<CloudSchedule[]> {
  const listed = await awsPages(
    (NextToken) => awsRest<{ Schedules?: Schedule[]; NextToken?: string }>(place, { host: 'scheduler', path: '/schedules', query: { NextToken, MaxResults: '100' } }),
    (page) => page.Schedules,
    (page) => page.NextToken,
    SCHEDULES_READ,
  );
  const found = await inPool(listed.filter((item) => item.Name && item.Target?.Arn === cluster), 5, async ({ Name = '', GroupName = 'default' }): Promise<CloudSchedule | null> => {
    const schedule = await awsRest<Schedule>(place, { host: 'scheduler', path: schedulePath(Name), query: { groupName: GroupName } });
    if (!runs(schedule.Target?.EcsParameters, family)) return null;
    return { id: `schedule:${GroupName}/${Name}`, label: Name, schedule: schedule.ScheduleExpression ?? '', timeZone: schedule.ScheduleExpressionTimezone ?? 'UTC', paused: schedule.State === 'DISABLED', lastRun: null, nextRun: null, source: 'eventbridge', target: scheduleTarget(schedule.Target?.EcsParameters) };
  });
  return found.flatMap((item) => item ?? []);
}

/** What starts tasks in a cluster: rules of EventBridge and schedules of EventBridge Scheduler, for one family or for all. */
export async function clusterSchedules(place: AwsPlace, cluster: string, family: string | null = null): Promise<CloudSchedule[]> {
  const found = await Promise.allSettled([ruleSchedules(place, cluster, family), schedulerSchedules(place, cluster, family)]);
  const refused = found.find((item) => item.status === 'rejected');
  const schedules = found.flatMap((item) => (item.status === 'fulfilled' ? item.value : []));
  if (refused?.status === 'rejected' && !schedules.length) throw refused.reason;
  return schedules;
}

export async function ecsSchedules(credentialId: string | null, target: AwsTarget): Promise<CloudSchedule[]> {
  const place = placeOf(credentialId, target);
  return clusterSchedules(place, await clusterArn(place, clusterOf(target)), familyOf(target));
}

export async function setEcsSchedulePaused(credentialId: string | null, target: AwsTarget, id: string, paused: boolean, dryRun: boolean): Promise<{ previous: boolean }> {
  const place = placeOf(credentialId, target);
  const schedule = (await ecsSchedules(credentialId, target)).find((item) => item.id === id);
  if (!schedule) throw new Error('That schedule does not start this task.');
  if (dryRun) return { previous: schedule.paused };
  if (id.startsWith('rule:')) await awsJson(place, 'events', paused ? 'DisableRule' : 'EnableRule', { Name: schedule.label });
  else {
    const groupName = id.slice('schedule:'.length).split('/')[0];
    const kept = await awsRest<Schedule>(place, { host: 'scheduler', path: schedulePath(schedule.label), query: { groupName } });
    await awsRest(place, { host: 'scheduler', method: 'PUT', path: schedulePath(schedule.label), body: { ...omit(kept, 'Arn', 'CreationDate', 'LastModificationDate', 'Name'), State: paused ? 'DISABLED' : 'ENABLED' } });
  }
  return { previous: schedule.paused };
}

/** The subnets and groups of a task that runs now, read from its network interface. */
async function networkOfTask(place: AwsPlace, tasks: readonly EcsTask[]): Promise<EcsNetwork | null> {
  const details = tasks.flatMap((task) => task.attachments ?? []).map((item) => new Map((item.details ?? []).map((detail) => [detail.name ?? '', detail.value ?? ''])));
  const attached = details.find((item) => item.get('subnetId') && item.get('networkInterfaceId'));
  if (!attached) return null;
  const answer = await awsQuery(place, 'ec2', 'DescribeNetworkInterfaces', { NetworkInterfaceId: [attached.get('networkInterfaceId')!] }).catch(() => undefined);
  const [face] = xmlList(answer, 'networkInterfaceSet');
  if (!face) return null;
  const groups = xmlList(face, 'groupSet').flatMap((group) => xmlTexts(group, 'groupId'));
  return { awsvpcConfiguration: { subnets: [attached.get('subnetId')!], securityGroups: groups, assignPublicIp: face.association ? 'ENABLED' : 'DISABLED' } };
}

const awsvpc = (network: NonNullable<EcsScheduleTarget['network']>): EcsNetwork => ({ awsvpcConfiguration: { subnets: network.subnets, securityGroups: network.securityGroups, ...(network.assignPublicIp ? { assignPublicIp: network.assignPublicIp } : {}) } });

/**
 * Start a task of the family now, the way its schedule does it. A task with a network of its
 * own needs subnets; they come from the schedule, or from a task that is running.
 */
export async function runEcsTask(credentialId: string | null, target: AwsTarget, overrides: RunOverrides, by: string, dryRun: boolean): Promise<string | null> {
  if (overrides.taskCount !== null || overrides.timeoutSeconds !== null) throw new Error('A task of ECS has no number of tasks and no time limit to set for one run.');
  const place = placeOf(credentialId, target);
  const [{ definition }, schedules, tasks] = await Promise.all([taskDefinition(place, target.name), ecsSchedules(credentialId, target).catch(() => []), familyTasks(place, target)]);
  const schedule = schedules.find((item) => item.target.network) ?? schedules[0];
  const network = schedule?.target.network ? awsvpc(schedule.target.network) : definition.networkMode === 'awsvpc' ? await networkOfTask(place, tasks) : null;
  if (definition.networkMode === 'awsvpc' && !network) throw new Error('The task has a network of its own (awsvpc), and neither a schedule nor a running task tells its subnets. Start it once from the AWS console or add a schedule to it.');
  const main = mainContainer(definition);
  const changed = overrides.args !== null || overrides.env.length > 0;
  if (dryRun) return null;
  const last = tasks[0];
  const launchType = schedule?.target.launchType ?? last?.launchType ?? ((definition.requiresCompatibilities as string[] | undefined)?.includes('FARGATE') ? 'FARGATE' : undefined);
  const answer = await awsJson<{ tasks?: EcsTask[]; failures?: { reason?: string; detail?: string }[] }>(place, 'ecs', 'RunTask', {
    cluster: clusterOf(target),
    taskDefinition: definition.taskDefinitionArn ?? target.name,
    count: 1,
    startedBy: by.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 36) || 'manual',
    ...(last?.capacityProviderName ? { capacityProviderStrategy: [{ capacityProvider: last.capacityProviderName, weight: 1 }] } : launchType ? { launchType } : {}),
    ...(network ? { networkConfiguration: network } : {}),
    ...(changed && main?.name ? { overrides: { containerOverrides: [{ name: main.name, ...(overrides.args ? { command: overrides.args } : {}), ...(overrides.env.length ? { environment: overrides.env } : {}) }] } } : {}),
  });
  const [failure] = answer.failures ?? [];
  if (failure && !answer.tasks?.length) throw new Error([failure.reason, failure.detail].filter(Boolean).join(': ') || 'ECS did not start the task.');
  return arnName(answer.tasks?.[0]?.taskArn) || null;
}

export async function ecsRun(credentialId: string | null, target: AwsTarget, task: string): Promise<EcsTask> {
  const place = placeOf(credentialId, target);
  const [found] = await describeTasks(place, clusterOf(target), [task]);
  if (!found || taskFamily(found.taskDefinitionArn) !== familyOf(target)) throw new Error('ECS no longer knows this task: it keeps one for about an hour after it stopped.');
  return found;
}

export async function stopEcsTask(credentialId: string | null, target: AwsTarget, task: string, by: string, dryRun: boolean): Promise<void> {
  const found = await ecsRun(credentialId, target, task);
  if (found.lastStatus === 'STOPPED') throw new Error('Only a task that has not finished can be stopped.');
  if (!dryRun) await awsJson(placeOf(credentialId, target), 'ecs', 'StopTask', { cluster: clusterOf(target), task: found.taskArn ?? task, reason: `Stopped by ${by}`.slice(0, 255) });
}

