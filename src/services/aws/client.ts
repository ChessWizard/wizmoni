import { awsHome } from '@/core/aws/places';
import type { XmlValue } from '@/core/aws/xml';
import { parseXml, xmlAt } from '@/core/aws/xml';
import { awsAccess } from './auth';
import type { AwsAnswer } from './send';
import { awsSend, awsUrl } from './send';
import { presignAws } from './sign';

/** Which credential is used and where: every reading of AWS begins with it. */
export interface AwsPlace {
  credentialId: string | null;
  region: string;
}

interface JsonService {
  host: string;
  target: string;
  version: '1.0' | '1.1';
}

const JSON_SERVICES = {
  ecs: { host: 'ecs', target: 'AmazonEC2ContainerServiceV20141113', version: '1.1' },
  logs: { host: 'logs', target: 'Logs_20140328', version: '1.1' },
  cloudwatch: { host: 'monitoring', target: 'GraniteServiceVersion20100801', version: '1.0' },
  secrets: { host: 'secretsmanager', target: 'secretsmanager', version: '1.1' },
  ssm: { host: 'ssm', target: 'AmazonSSM', version: '1.1' },
  billing: { host: 'ce', target: 'AWSInsightsIndexService', version: '1.1' },
  waf: { host: 'wafv2', target: 'AWSWAF_20190729', version: '1.1' },
  scaling: { host: 'application-autoscaling', target: 'AnyScaleFrontendService', version: '1.1' },
  events: { host: 'events', target: 'AWSEvents', version: '1.1' },
  trail: { host: 'cloudtrail', target: 'com.amazonaws.cloudtrail.v20131101.CloudTrail_20131101', version: '1.1' },
} as const satisfies Record<string, JsonService>;
export type AwsJsonService = keyof typeof JSON_SERVICES;

const QUERY_SERVICES = {
  ec2: { host: 'ec2', version: '2016-11-15' },
  rds: { host: 'rds', version: '2014-10-31' },
  elasticache: { host: 'elasticache', version: '2015-02-02' },
  elb: { host: 'elasticloadbalancing', version: '2015-12-01' },
  iam: { host: 'iam', version: '2010-05-08' },
  sts: { host: 'sts', version: '2011-06-15' },
} as const;
export type AwsQueryService = keyof typeof QUERY_SERVICES;

/** Where something was looked for, for the end of an error: nothing where the connection's own region was used. */
export const inRegion = (place: Pick<AwsPlace, 'region'>): string => (place.region ? ` in ${place.region}` : '');

const PAGES = 40;
const textOf = (answer: AwsAnswer): string => new TextDecoder().decode(answer.bytes);

function regionOf(place: AwsPlace, access: { region: string }): string {
  return place.region || access.region;
}

export async function awsJson<T>(place: AwsPlace, service: AwsJsonService, action: string, body: object = {}, timeoutMs?: number): Promise<T> {
  const access = await awsAccess(place.credentialId);
  const { host, target, version } = JSON_SERVICES[service];
  const region = service === 'billing' ? awsHome(regionOf(place, access)) : regionOf(place, access);
  const answer = await awsSend(access.keys, { host, region, headers: { 'content-type': `application/x-amz-json-${version}`, 'x-amz-target': `${target}.${action}` }, body: JSON.stringify(body), timeoutMs });
  const text = textOf(answer);
  return (text ? JSON.parse(text) : {}) as T;
}

class NamedList {
  constructor(
    readonly name: string,
    readonly items: readonly QueryInput[],
  ) {}
}

type QueryInput = string | number | boolean | undefined | null | NamedList | readonly QueryInput[] | { [name: string]: QueryInput };

/** A list whose entries have a name of their own in the request: `Tags.Tag.1.Key` instead of `Tags.member.1.Key`. */
export function namedList(name: string, items: readonly QueryInput[]): NamedList {
  return new NamedList(name, items);
}

/** `{ Filter: [{ Name: 'x', Value: ['a'] }] }` → `Filter.1.Name=x&Filter.1.Value.1=a`, the way the Query services want lists. */
function flatten(prefix: string, value: QueryInput, member: string, out: URLSearchParams): void {
  if (value === undefined || value === null) return;
  if (value instanceof NamedList) value.items.forEach((item, index) => flatten(`${prefix}.${value.name}.${index + 1}`, item, member, out));
  else if (Array.isArray(value)) (value as readonly QueryInput[]).forEach((item, index) => flatten(`${prefix}${member}.${index + 1}`, item, member, out));
  else if (typeof value === 'object') for (const [name, inner] of Object.entries(value)) flatten(prefix ? `${prefix}.${name}` : name, inner, member, out);
  else out.append(prefix, String(value));
}

export function awsForm(service: AwsQueryService, action: string, input: Record<string, QueryInput>): URLSearchParams {
  const form = new URLSearchParams({ Action: action, Version: QUERY_SERVICES[service].version });
  flatten('', input, service === 'ec2' ? '' : '.member', form);
  return form;
}

export async function awsQuery(place: AwsPlace, service: AwsQueryService, action: string, input: Record<string, QueryInput> = {}, timeoutMs?: number): Promise<XmlValue | undefined> {
  const access = await awsAccess(place.credentialId);
  const global = service === 'iam';
  const region = global ? awsHome(regionOf(place, access)) : regionOf(place, access);
  const answer = await awsSend(access.keys, { host: QUERY_SERVICES[service].host, region, global, headers: { 'content-type': 'application/x-www-form-urlencoded; charset=utf-8' }, body: awsForm(service, action, input).toString(), timeoutMs });
  const xml = parseXml(textOf(answer));
  return service === 'ec2' ? xmlAt(xml, `${action}Response`) : xmlAt(xml, `${action}Response`, `${action}Result`) ?? xmlAt(xml, `${action}Response`);
}

export interface AwsRest {
  host: 'lambda' | 'eks' | 'guardduty' | 'securityhub' | 'batch' | 'scheduler';
  method?: string;
  path: string;
  query?: Record<string, string | undefined>;
  body?: unknown;
  timeoutMs?: number;
}

export async function awsRest<T>(place: AwsPlace, call: AwsRest): Promise<T> {
  const access = await awsAccess(place.credentialId);
  const answer = await awsSend(access.keys, {
    host: call.host,
    region: regionOf(place, access),
    method: call.method ?? 'GET',
    path: call.path,
    query: call.query,
    headers: call.body === undefined ? {} : { 'content-type': 'application/json' },
    body: call.body === undefined ? undefined : JSON.stringify(call.body),
    timeoutMs: call.timeoutMs,
  });
  const text = textOf(answer);
  return (text ? JSON.parse(text) : {}) as T;
}

/** Every page of a listing; `next` tells where the following one begins. */
export async function awsPages<P, T>(read: (token: string | undefined) => Promise<P>, itemsOf: (page: P) => readonly T[] | undefined, next: (page: P) => string | null | undefined, most = 5_000): Promise<T[]> {
  const out: T[] = [];
  let token: string | undefined;
  for (let page = 0; page < PAGES && out.length < most; page += 1) {
    const found = await read(token);
    out.push(...(itemsOf(found) ?? []));
    token = next(found) || undefined;
    if (!token) break;
  }
  return out.slice(0, most);
}

export interface AwsIdentity {
  account: string;
  arn: string;
}

export async function awsIdentity(place: AwsPlace): Promise<AwsIdentity> {
  const found = await awsQuery(place, 'sts', 'GetCallerIdentity');
  const read = (name: string) => {
    const value = xmlAt(found, name);
    return typeof value === 'string' ? value : '';
  };
  return { account: read('Account'), arn: read('Arn') };
}

/** A login token for an EKS cluster: an address of STS that says who asks, signed for that cluster. */
export async function eksToken(place: AwsPlace, cluster: string, at = new Date()): Promise<string> {
  const access = await awsAccess(place.credentialId);
  const region = regionOf(place, access);
  const url = awsUrl({ host: 'sts', region, query: { Action: 'GetCallerIdentity', Version: '2011-06-15' } });
  const signed = presignAws({ method: 'GET', url, headers: { 'x-k8s-aws-id': cluster }, service: 'sts', region, keys: access.keys, expiresSec: 60, at });
  return `k8s-aws-v1.${Buffer.from(signed).toString('base64url')}`;
}
