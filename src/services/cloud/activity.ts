import type { ActivityLogEntry, AuditLogEntry, CloudChange, TrailEvent } from '@/core/cloud/activity';
import { activityChanges, auditChanges, trailChange } from '@/core/cloud/activity';
import { AZURE_API } from '@/core/azure/places';
import type { AwsHost, HostTarget } from '@/core/hosts/target';
import { azureHostId, hostProject, isAwsHost, isAzureHost } from '@/core/hosts/target';
import type { AwsPlace } from '@/services/aws/client';
import { awsJson } from '@/services/aws/client';
import { azurePages } from '@/services/azure/client';
import { gcpFetch } from '@/services/gcp/auth';

export interface Range {
  from: number;
  to: number;
}

const TRAIL_PAGES = 4;
const AZURE_FIELDS = 'eventTimestamp,caller,operationName,resourceId,status,subStatus,httpRequest,eventDataId,operationId,correlationId,properties';

type TrailKey = 'ResourceName' | 'EventSource' | 'ReadOnly';

/** The events CloudTrail kept of the last 90 days that carry one value; it answers two questions a second for a whole account, so pages are asked for one after another. */
export async function trailEvents(place: AwsPlace, key: TrailKey, value: string, { from, to }: Range, pages = TRAIL_PAGES): Promise<TrailEvent[]> {
  const events: TrailEvent[] = [];
  let token: string | undefined;
  for (let page = 0; page < pages; page += 1) {
    const answer = await awsJson<{ Events?: TrailEvent[]; NextToken?: string }>(place, 'trail', 'LookupEvents', {
      LookupAttributes: [{ AttributeKey: key, AttributeValue: value }],
      StartTime: Math.floor(from / 1000),
      EndTime: Math.ceil(to / 1000),
      MaxResults: 50,
      ...(token ? { NextToken: token } : {}),
    });
    events.push(...(answer.Events ?? []));
    token = answer.NextToken;
    if (!token) break;
  }
  return events;
}

/** ECS names no resources in its events, so its own are found by their text. */
async function awsActivity(place: AwsPlace, host: AwsHost, range: Range): Promise<CloudChange[]> {
  const [name] = host.name.split(':');
  const ecs = host.type === 'aws_ecs' || host.type === 'aws_ecs_task';
  const found = ecs ? (await trailEvents(place, 'EventSource', 'ecs.amazonaws.com', range)).filter((event) => event.CloudTrailEvent?.includes(name)) : await trailEvents(place, 'ResourceName', name, range, 2);
  return found.filter((event) => event.ReadOnly !== 'true').map(trailChange);
}

export async function azureActivity(credentialId: string | null, subscription: string, range: Range, only: { resource?: string; provider?: string } = {}, most = 500): Promise<CloudChange[]> {
  const filter = [`eventTimestamp ge '${new Date(range.from).toISOString()}'`, `eventTimestamp le '${new Date(range.to).toISOString()}'`, ...(only.resource ? [`resourceUri eq '${only.resource.replace(/'/g, "''")}'`] : []), ...(only.provider ? [`resourceProvider eq '${only.provider}'`] : [])].join(' and ');
  const entries = await azurePages<ActivityLogEntry>(credentialId, `/subscriptions/${encodeURIComponent(subscription)}/providers/Microsoft.Insights/eventtypes/management/values`, { version: AZURE_API.insights, query: { $filter: filter, $select: AZURE_FIELDS } }, most);
  return activityChanges(entries);
}

const RE2_SPECIAL = /[.*+?^${}()|[\]\\/]/g;

export async function gcpActivity(credentialId: string | null, project: string, range: Range, only: { name?: string; methods?: string } = {}, most = 200): Promise<CloudChange[]> {
  const filter = [
    'log_id("cloudaudit.googleapis.com/activity")',
    `timestamp>="${new Date(range.from).toISOString()}"`,
    `timestamp<="${new Date(range.to).toISOString()}"`,
    ...(only.name ? [`protoPayload.resourceName=~"/${only.name.replace(RE2_SPECIAL, '\\\\$&')}(/|$)"`] : []),
    ...(only.methods ? [`protoPayload.methodName=~"${only.methods}"`] : []),
  ].join(' AND ');
  const answer = await gcpFetch<{ entries?: AuditLogEntry[] }>(credentialId, 'https://logging.googleapis.com/v2/entries:list', {
    method: 'POST',
    body: { resourceNames: [`projects/${project}`], filter, orderBy: 'timestamp desc', pageSize: most },
    quotaProject: project,
  });
  return auditChanges(answer.entries ?? []);
}

/** Who changed the place a resource runs on, newest first. */
export async function hostActivity(credentialId: string | null, host: HostTarget, range: Range): Promise<CloudChange[]> {
  if (isAwsHost(host)) return awsActivity({ credentialId, region: host.region }, host, range);
  if (isAzureHost(host)) return azureActivity(credentialId, host.subscription, range, { resource: azureHostId(host) });
  const project = hostProject(host);
  const name = 'name' in host ? host.name : 'instance' in host ? host.instance : '';
  if (!project || !name) throw new Error('The resource does not run on a cloud wizmoni can ask.');
  return gcpActivity(credentialId, project, range, { name });
}
