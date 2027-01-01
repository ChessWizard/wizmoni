import type { XmlElement } from '../aws/xml';
import { xmlList, xmlText } from '../aws/xml';
import { arnName, awsConsole } from '../aws/places';
import type { PortRange } from '../security/ports';
import { isWorldRange } from '../security/ports';
import type { Severity } from '../rules/types';
import type { OpenDoor } from './doors';
import { doorIssues } from './doors';
import type { CloudGuard, CloudIssue, CloudScope } from './model';
import { daysSince, fact, issueOf, moment } from './model';

export const awsScope = (account: string, region: string): CloudScope => ({ cloud: 'aws', account, region });
const global = (scope: CloudScope): CloudScope => ({ ...scope, region: '' });
const part = encodeURIComponent;
const ADMINS_MANY = 3;
const UNUSED_AFTER_DAYS = 90;

export interface CredentialRow {
  user: string;
  password: boolean;
  mfa: boolean;
  keys: { created: string; lastUsed: string }[];
}

const known = (value: string | undefined): string => (value && !/^(?:N\/A|not_supported|no_information)$/i.test(value) ? value : '');

/** The credential report of IAM. A user name may hold a comma, so the columns after it are counted from the end of a line. */
export function credentialRows(report: string): CredentialRow[] {
  const [head = '', ...lines] = report.split(/\r?\n/).filter(Boolean);
  const names = head.split(',');
  return lines.map((line) => {
    const cells = line.split(',');
    const tail = cells.slice(-(names.length - 2));
    const at = (name: string) => tail[names.indexOf(name) - 2];
    const first = cells.slice(0, cells.length - tail.length).join(',');
    return {
      user: first.slice(0, first.indexOf(',arn:')) || first,
      password: at('password_enabled') === 'true',
      mfa: at('mfa_active') === 'true',
      keys: ['access_key_1', 'access_key_2'].flatMap((key) => (at(`${key}_active`) === 'true' ? [{ created: known(at(`${key}_last_rotated`)), lastUsed: known(at(`${key}_last_used_date`)) }] : [])),
    };
  });
}

const ROOT = '<root_account>';
export interface UserKey {
  id: string;
  created: string;
  active: boolean;
}

const seconds = (value: string): number => Math.floor(Date.parse(value) / 1000);
const userUrl = (scope: CloudScope, user: string) => awsConsole(scope.region, `iam/home#/users/details/${part(user)}?section=security_credentials`);

/** The users whose keys need a second look: the report names no key and is up to four hours old. */
export function usersToCheck(rows: readonly CredentialRow[], limitDays: number, now: number): string[] {
  return rows.filter((row) => row.user !== ROOT && row.keys.some((key) => (daysSince(key.created, now) ?? 0) > Math.min(limitDays, UNUSED_AFTER_DAYS))).map((row) => row.user);
}

export interface Admin {
  user: string;
  /** The policy that makes the user an administrator, when it is attached to the user and not to a group. */
  policy: string | null;
}

export function credentialIssues(at: CloudScope, rows: readonly CredentialRow[], keysOf: ReadonlyMap<string, readonly UserKey[]>, admins: readonly Admin[], limitDays: number, now: number): CloudIssue[] {
  const scope = global(at);
  const administers = new Map(admins.map((item) => [item.user, item]));
  const out = rows.flatMap((row): CloudIssue[] => {
    if (row.user === ROOT) {
      const url = awsConsole(at.region, 'iam/home#/security_credentials');
      return [...(row.mfa ? [] : [issueOf(scope, 'identity.root_mfa', 'CRIT', { id: 'root', name: 'root', url })]), ...(row.keys.length ? [issueOf(scope, 'keys.root', 'CRIT', { id: 'root', name: 'root', facts: [moment('created', row.keys[0].created), moment('lastUsed', row.keys[0].lastUsed)], url })] : [])];
    }
    const url = userUrl(at, row.user);
    const admin = administers.get(row.user);
    const role = admin ? 'AdministratorAccess' : '';
    const signIn = row.password && !row.mfa ? [issueOf(scope, 'identity.no_mfa', admin ? 'CRIT' : 'WARN', { name: row.user, facts: [fact('role', role)], url })] : [];
    const wide = admin && !row.password && row.keys.length ? [issueOf(scope, 'identity.wide', 'WARN', { name: row.user, params: { role }, facts: [fact('role', role), moment('lastUsed', row.keys[0].lastUsed)], url, repairs: admin.policy ? [{ id: 'aws.policy.detach', args: { user: row.user, policy: admin.policy } }] : [] })] : [];
    const real = keysOf.get(row.user);
    const keys = row.keys.flatMap((key): CloudIssue[] => {
      const found = real?.find((item) => seconds(item.created) === seconds(key.created));
      const days = daysSince(key.created, now);
      if (days === null || (real && !found?.active)) return [];
      const idle = key.lastUsed ? daysSince(key.lastUsed, now) : days;
      const draft = { id: found?.id ?? `${row.user}/${key.created}`, name: found ? `…${found.id.slice(-4)}` : row.user, facts: [fact('owner', row.user), moment('created', key.created), moment('lastUsed', key.lastUsed)], url, repairs: found ? [{ id: 'aws.key.disable' as const, args: { user: row.user, key: found.id } }] : [] };
      if (days > UNUSED_AFTER_DAYS && idle !== null && idle > UNUSED_AFTER_DAYS) return [issueOf(scope, 'keys.unused', 'WARN', { ...draft, params: { owner: row.user, days, idle } })];
      return days > limitDays ? [issueOf(scope, 'keys.old', 'WARN', { ...draft, params: { owner: row.user, days, limit: limitDays } })] : [];
    });
    const left = (real ?? []).filter((key) => !key.active).map((key) => issueOf(scope, 'keys.leftover', 'INFO', { id: key.id, name: `…${key.id.slice(-4)}`, params: { owner: row.user, days: daysSince(key.created, now) ?? 0 }, facts: [fact('owner', row.user), moment('created', key.created)], url, repairs: [{ id: 'aws.key.delete', args: { user: row.user, key: key.id } }] }));
    return [...signIn, ...wide, ...keys, ...left];
  });
  if (administers.size > ADMINS_MANY) out.push(issueOf(scope, 'identity.admins', 'INFO', { id: 'admins', name: scope.account, params: { count: administers.size }, facts: [fact('members', [...administers.keys()].join(', ')), fact('role', 'AdministratorAccess')], url: awsConsole(at.region, 'iam/home#/users') }));
  return out;
}

interface Statement {
  Effect?: string;
  Principal?: unknown;
  Condition?: unknown;
}

function trustsEveryone(document: string): boolean {
  try {
    const policy = JSON.parse(decodeURIComponent(document)) as { Statement?: Statement | Statement[] };
    const statements = Array.isArray(policy.Statement) ? policy.Statement : policy.Statement ? [policy.Statement] : [];
    const anyone = (principal: unknown): boolean => principal === '*' || (typeof principal === 'object' && principal !== null && [(principal as { AWS?: unknown }).AWS].flat().includes('*'));
    return statements.some((statement) => statement.Effect === 'Allow' && anyone(statement.Principal) && !statement.Condition);
  } catch {
    return false;
  }
}

export function roleIssues(at: CloudScope, roles: readonly XmlElement[]): CloudIssue[] {
  return roles
    .filter((role) => trustsEveryone(xmlText(role, 'AssumeRolePolicyDocument')))
    .map((role) => {
      const name = xmlText(role, 'RoleName');
      return issueOf(global(at), 'identity.public', 'CRIT', { id: `role/${name}`, name, params: { role: name }, facts: [fact('role', name)], url: awsConsole(at.region, `iam/home#/roles/details/${part(name)}?section=trust_relationships`) });
    });
}

/** Security groups, by the rules that let the whole internet in; `faces` holds the network interfaces with a public address. */
export function groupIssues(scope: CloudScope, groups: readonly XmlElement[], rules: readonly XmlElement[], faces: readonly XmlElement[] | null): CloudIssue[] {
  const doors = groups.flatMap((group): OpenDoor[] => {
    const id = xmlText(group, 'groupId');
    const open = rules.filter((rule) => xmlText(rule, 'groupId') === id && xmlText(rule, 'isEgress') !== 'true' && [xmlText(rule, 'cidrIpv4'), xmlText(rule, 'cidrIpv6')].some(isWorldRange));
    if (!open.length) return [];
    const name = xmlText(group, 'groupName');
    const ports = open.filter((rule) => /^(?:tcp|6)$/.test(xmlText(rule, 'ipProtocol'))).map((rule): PortRange => ({ from: Number(xmlText(rule, 'fromPort')), to: Number(xmlText(rule, 'toPort')) }));
    const args = { group: id, rules: open.map((rule) => xmlText(rule, 'securityGroupRuleId')).join(',') };
    return [
      {
        id,
        name: name ? `${name} (${id})` : id,
        network: xmlText(group, 'vpcId'),
        sources: [...new Set(open.map((rule) => xmlText(rule, 'cidrIpv4') || xmlText(rule, 'cidrIpv6')))],
        all: open.some((rule) => xmlText(rule, 'ipProtocol') === '-1'),
        tcp: ports,
        targets: '',
        reached: faces?.filter((face) => xmlText(face, 'association', 'publicIp') && xmlList(face, 'groupSet').some((item) => xmlText(item, 'groupId') === id)).length ?? null,
        url: awsConsole(scope.region, `ec2/home?region=${scope.region}#SecurityGroup:groupId=${part(id)}`),
        repairs: [
          { id: 'aws.group.narrow', args },
          { id: 'aws.group.close', args },
        ],
      },
    ];
  });
  return doorIssues(scope, doors);
}

export interface S3Facts {
  name: string;
  region: string;
  blocked: boolean;
  policy: boolean;
  acl: 'read' | 'write' | null;
}

export function s3Issues(at: CloudScope, buckets: readonly S3Facts[]): CloudIssue[] {
  return buckets
    .filter((bucket) => !bucket.blocked && (bucket.policy || bucket.acl))
    .map((bucket) =>
      issueOf(global(at), 'data.bucket_public', bucket.acl === 'write' ? 'CRIT' : 'WARN', {
        name: bucket.name,
        place: bucket.region,
        params: { access: `msg:cloudsec.access.${bucket.acl === 'write' ? 'write' : 'read'}` },
        facts: [fact('region', bucket.region), fact('role', [bucket.policy ? 'bucket policy' : '', bucket.acl ? `ACL ${bucket.acl}` : ''].filter(Boolean).join(', '))],
        url: awsConsole(bucket.region || at.region, `s3/buckets/${part(bucket.name)}?tab=permissions`),
        repairs: [{ id: 'aws.bucket.prevent', args: { bucket: bucket.name } }],
      }),
    );
}

export function databaseIssues(scope: CloudScope, instances: readonly XmlElement[], clusters: readonly XmlElement[], rules: readonly XmlElement[] | null): CloudIssue[] {
  const doors = (rules ?? []).filter((rule) => xmlText(rule, 'isEgress') !== 'true' && [xmlText(rule, 'cidrIpv4'), xmlText(rule, 'cidrIpv6')].some(isWorldRange));
  const own = (item: XmlElement, cluster: boolean): CloudIssue[] => {
    const name = xmlText(item, cluster ? 'DBClusterIdentifier' : 'DBInstanceIdentifier');
    if (!name) return [];
    const inCluster = !cluster && Boolean(xmlText(item, 'DBClusterIdentifier'));
    const replica = !cluster && Boolean(xmlText(item, 'ReadReplicaSourceDBInstanceIdentifier'));
    const args: Record<string, string> = cluster ? { cluster: name } : { instance: name };
    const port = Number(xmlText(item, 'Endpoint', 'Port')) || 0;
    const groups = xmlList(item, 'VpcSecurityGroups').map((group) => xmlText(group, 'VpcSecurityGroupId'));
    const world = doors.filter((rule) => groups.includes(xmlText(rule, 'groupId')) && (xmlText(rule, 'ipProtocol') === '-1' || (Number(xmlText(rule, 'fromPort')) <= port && port <= Number(xmlText(rule, 'toPort')))));
    const draft = {
      name,
      id: `${cluster ? 'cluster/' : ''}${name}`,
      place: scope.region,
      facts: [fact('version', [xmlText(item, 'Engine'), xmlText(item, 'EngineVersion')].filter(Boolean).join(' ')), fact('address', xmlText(item, 'Endpoint', 'Address')), fact('sources', [...new Set(world.map((rule) => xmlText(rule, 'cidrIpv4') || xmlText(rule, 'cidrIpv6')))].join(', '))],
      url: awsConsole(scope.region, `rds/home?region=${scope.region}#database:id=${part(name)};is-cluster=${cluster}`),
    };
    const outside = !cluster && xmlText(item, 'PubliclyAccessible') === 'true';
    const kept = Number(xmlText(item, 'BackupRetentionPeriod'));
    return [
      ...(outside ? [issueOf(scope, world.length ? 'data.database_open' : 'data.database_public', world.length ? 'CRIT' : 'INFO', { ...draft, params: world.length ? {} : { behind: 'msg:cloudsec.database.public' }, repairs: [{ id: 'aws.db.private', args }] })] : []),
      ...(xmlText(item, 'StorageEncrypted') === 'false' && !inCluster ? [issueOf(scope, 'data.database_unencrypted', 'WARN', draft)] : []),
      ...(kept === 0 && !inCluster && !replica ? [issueOf(scope, 'data.database_backups', 'WARN', { ...draft, repairs: [{ id: 'aws.db.backups', args }] })] : []),
      ...(xmlText(item, 'DeletionProtection') === 'false' && !inCluster && !replica ? [issueOf(scope, 'data.database_protection', 'INFO', { ...draft, repairs: [{ id: 'aws.db.protect', args }] })] : []),
    ];
  };
  return [...clusters.flatMap((item) => own(item, true)), ...instances.flatMap((item) => own(item, false))];
}

export function instanceIssues(scope: CloudScope, instances: readonly XmlElement[]): CloudIssue[] {
  return instances.flatMap((instance): CloudIssue[] => {
    const id = xmlText(instance, 'instanceId');
    if (!id || xmlText(instance, 'metadataOptions', 'httpTokens') !== 'optional' || xmlText(instance, 'metadataOptions', 'httpEndpoint') === 'disabled' || /^(?:terminated|shutting-down)$/.test(xmlText(instance, 'instanceState', 'name'))) return [];
    const name = xmlText(xmlList(instance, 'tagSet').find((tag) => xmlText(tag, 'key') === 'Name'), 'value');
    const address = xmlText(instance, 'ipAddress');
    return [issueOf(scope, 'compute.metadata_v1', address ? 'WARN' : 'INFO', { id, name: name ? `${name} (${id})` : id, place: xmlText(instance, 'placement', 'availabilityZone'), facts: [fact('address', address), fact('role', arnName(xmlText(instance, 'iamInstanceProfile', 'arn')))], url: awsConsole(scope.region, `ec2/home?region=${scope.region}#InstanceDetails:instanceId=${part(id)}`), repairs: [{ id: 'aws.instance.metadata_v2', args: { instance: id } }] })];
  });
}

export interface EksCluster {
  name?: string;
  version?: string;
  endpoint?: string;
  resourcesVpcConfig?: { endpointPublicAccess?: boolean; publicAccessCidrs?: string[] };
}

export function eksIssues(scope: CloudScope, clusters: readonly EksCluster[]): CloudIssue[] {
  return clusters
    .filter(({ resourcesVpcConfig: network }) => network?.endpointPublicAccess && (network.publicAccessCidrs ?? ['0.0.0.0/0']).some(isWorldRange))
    .map(({ name = '', version, endpoint }) => issueOf(scope, 'compute.cluster_open', 'WARN', { name, place: scope.region, facts: [fact('version', version), fact('address', endpoint)], url: awsConsole(scope.region, `eks/home?region=${scope.region}#/clusters/${part(name)}?selectedTab=cluster-networking-tab`) }));
}

export interface Trail {
  Name?: string;
  TrailARN?: string;
  HomeRegion?: string;
  IsMultiRegionTrail?: boolean;
}

export function trailIssues(scope: CloudScope, trails: readonly { trail: Trail; logging: boolean }[]): CloudIssue[] {
  if (trails.some((item) => item.logging)) return [];
  const own = trails.find((item) => item.trail.HomeRegion === scope.region);
  return [issueOf(scope, 'logging.off', 'WARN', { id: 'cloudtrail', name: 'CloudTrail', place: scope.region, facts: [fact('resource', own?.trail.TrailARN)], url: awsConsole(scope.region, `cloudtrailv2/home?region=${scope.region}#/trails`), repairs: own?.trail.TrailARN ? [{ id: 'aws.trail.start', args: { trail: own.trail.TrailARN } }] : [] })];
}

export function detectorIssues(scope: CloudScope, detectors: readonly string[]): CloudIssue[] {
  return detectors.length ? [] : [issueOf(scope, 'logging.detector_off', 'INFO', { id: 'guardduty', name: 'GuardDuty', place: scope.region, url: awsConsole(scope.region, `guardduty/home?region=${scope.region}#/`) })];
}

export interface GuardDutyFinding {
  id?: string;
  title?: string;
  description?: string;
  type?: string;
  severity?: number;
  updatedAt?: string;
  resource?: { resourceType?: string; instanceDetails?: { instanceId?: string }; accessKeyDetails?: { userName?: string }; s3BucketDetails?: { name?: string }[]; eksClusterDetails?: { name?: string }; ecsClusterDetails?: { name?: string }; lambdaDetails?: { functionName?: string }; rdsDbInstanceDetails?: { dbInstanceIdentifier?: string } };
}

const guardDutySeverity = (value: number): Severity => (value >= 7 ? 'CRIT' : value >= 4 ? 'WARN' : 'INFO');

export function guardDutyIssues(scope: CloudScope, detector: string, findings: readonly GuardDutyFinding[]): CloudIssue[] {
  return findings.flatMap((finding): CloudIssue[] => {
    if (!finding.id) return [];
    const about = finding.resource;
    const name = about?.instanceDetails?.instanceId ?? about?.accessKeyDetails?.userName ?? about?.s3BucketDetails?.[0]?.name ?? about?.eksClusterDetails?.name ?? about?.ecsClusterDetails?.name ?? about?.lambdaDetails?.functionName ?? about?.rdsDbInstanceDetails?.dbInstanceIdentifier ?? about?.resourceType ?? '';
    return [
      issueOf(scope, 'provider.finding', guardDutySeverity(finding.severity ?? 0), {
        id: finding.id,
        name,
        place: scope.region,
        params: { title: finding.title ?? finding.type ?? '' },
        facts: [fact('product', 'GuardDuty'), fact('class', finding.type), fact('resource', about?.resourceType), fact('description', finding.description)],
        url: awsConsole(scope.region, `guardduty/home?region=${scope.region}#/findings?macros=current&fId=${part(finding.id)}`),
        at: finding.updatedAt ? Date.parse(finding.updatedAt) : null,
        repairs: [{ id: 'aws.finding.archive', args: { detector, finding: finding.id } }],
      }),
    ];
  });
}

export interface HubFinding {
  Id?: string;
  ProductArn?: string;
  ProductName?: string;
  Title?: string;
  Description?: string;
  UpdatedAt?: string;
  Severity?: { Label?: string };
  Resources?: { Id?: string; Type?: string }[];
  Remediation?: { Recommendation?: { Text?: string; Url?: string } };
}

export function hubIssues(scope: CloudScope, findings: readonly HubFinding[]): CloudIssue[] {
  return findings.flatMap((finding): CloudIssue[] => {
    if (!finding.Id || !finding.ProductArn || finding.ProductName === 'GuardDuty') return [];
    const label = finding.Severity?.Label;
    const url = finding.Remediation?.Recommendation?.Url;
    return [
      issueOf(scope, 'provider.finding', label === 'CRITICAL' ? 'CRIT' : label === 'HIGH' ? 'WARN' : 'INFO', {
        id: finding.Id,
        name: arnName(finding.Resources?.[0]?.Id ?? '') || (finding.Resources?.[0]?.Type ?? ''),
        place: scope.region,
        params: { title: finding.Title ?? '' },
        facts: [fact('product', finding.ProductName ?? 'Security Hub'), fact('resource', finding.Resources?.[0]?.Id), fact('description', [finding.Description, finding.Remediation?.Recommendation?.Text].filter(Boolean).join('\n\n'))],
        url: url?.startsWith('https://') ? url : awsConsole(scope.region, `securityhub/home?region=${scope.region}#/findings`),
        at: finding.UpdatedAt ? Date.parse(finding.UpdatedAt) : null,
        repairs: [{ id: 'aws.finding.suppress', args: { finding: finding.Id, product: finding.ProductArn } }],
      }),
    ];
  });
}

export const AWS_GUARDS = ['s3.publicAccess', 'ebs.encryption', 'ebs.snapshots', 'ec2.metadata', 'ec2.images'] as const;
export type AwsGuardId = (typeof AWS_GUARDS)[number];

export const awsGuards = (states: Record<AwsGuardId, boolean | null>): CloudGuard[] => AWS_GUARDS.map((id) => ({ id, on: states[id], repair: states[id] === false ? { id: 'aws.guard.on', args: { guard: id } } : null }));
