import { createHash } from 'node:crypto';
import { arnName } from '@/core/aws/places';
import { xmlList, xmlText } from '@/core/aws/xml';
import type { XmlElement } from '@/core/aws/xml';
import type { AwsGuardId } from '@/core/cloudsec/aws';
import { isWorldRange } from '@/core/security/ports';
import { awsAccess } from '@/services/aws/auth';
import type { AwsPlace } from '@/services/aws/client';
import { awsIdentity, awsJson, awsQuery, awsRest } from '@/services/aws/client';
import { s3Send } from '@/services/aws/s3';
import type { PublicBlock } from '../aws';
import { accountBlock, blockXml, bucketBlock, WHOLE_BLOCK } from '../aws';
import type { Kept, Mender, RepairContext } from './model';
import { gone, own } from './model';

const placeOf = ({ credentialId, scope }: RepairContext): AwsPlace => ({ credentialId, region: scope.region });

interface GroupRule {
  id: string;
  protocol: string;
  from: string;
  to: string;
  v4: string;
  v6: string;
  description: string;
}

const ruleOf = (item: XmlElement): GroupRule => ({ id: xmlText(item, 'securityGroupRuleId'), protocol: xmlText(item, 'ipProtocol'), from: xmlText(item, 'fromPort'), to: xmlText(item, 'toPort'), v4: xmlText(item, 'cidrIpv4'), v6: xmlText(item, 'cidrIpv6'), description: xmlText(item, 'description') });

async function worldRules(context: RepairContext, { group, rules }: Record<string, string>): Promise<GroupRule[]> {
  const found = await awsQuery(placeOf(context), 'ec2', 'DescribeSecurityGroupRules', { Filter: [{ Name: 'group-id', Value: [group] }], MaxResults: 1_000 });
  const wanted = new Set(rules.split(','));
  const open = xmlList(found, 'securityGroupRuleSet').map(ruleOf).filter((rule) => wanted.has(rule.id) && (isWorldRange(rule.v4) || isWorldRange(rule.v6)));
  if (!open.length) throw gone(group);
  return open;
}

const isSix = (range: string): boolean => range.includes(':');

/** Adds rules to a security group and answers with the ids AWS gave them. */
async function allow(context: RepairContext, group: string, rules: readonly GroupRule[]): Promise<string[]> {
  const IpPermissions = rules.map(({ protocol, from, to, v4, v6, description }) => ({
    IpProtocol: protocol,
    ...(protocol === '-1' ? {} : { FromPort: from, ToPort: to }),
    ...(v4 ? { IpRanges: [{ CidrIp: v4, Description: description || undefined }] } : {}),
    ...(v6 ? { Ipv6Ranges: [{ CidrIpv6: v6, Description: description || undefined }] } : {}),
  }));
  return xmlList(await awsQuery(placeOf(context), 'ec2', 'AuthorizeSecurityGroupIngress', { GroupId: group, IpPermissions }), 'securityGroupRuleSet').map((item) => xmlText(item, 'securityGroupRuleId'));
}

const refuse = (context: RepairContext, group: string, ids: readonly string[]) => awsQuery(placeOf(context), 'ec2', 'RevokeSecurityGroupIngress', { GroupId: group, SecurityGroupRuleId: [...ids] });

const keyStatus = (context: RepairContext, { user, key }: Record<string, string>, Status: 'Active' | 'Inactive') => awsQuery(placeOf(context), 'iam', 'UpdateAccessKey', { UserName: user, AccessKeyId: key, Status });

async function refuseOwnKey(context: RepairContext, key: string, user: string): Promise<void> {
  if ((await awsAccess(context.credentialId)).keys.accessKeyId === key) throw own(user);
}

const bucketChange = (context: RepairContext, bucket: string, block: PublicBlock | null) => {
  const body = block ? blockXml(block) : undefined;
  return s3Send(context.credentialId, { bucket, method: block ? 'PUT' : 'DELETE', query: { publicAccessBlock: '' }, body, headers: body ? { 'content-md5': createHash('md5').update(body).digest('base64') } : {} });
};

/** One setting of an RDS instance or of an Aurora cluster. */
function databaseChange(field: string, wanted: string, now: boolean): Mender {
  const change = (context: RepairContext, { cluster, instance }: Record<string, string>, value: string) => awsQuery(placeOf(context), 'rds', cluster ? 'ModifyDBCluster' : 'ModifyDBInstance', { ...(cluster ? { DBClusterIdentifier: cluster } : { DBInstanceIdentifier: instance }), [field]: value, ApplyImmediately: now });
  return {
    async apply(context, args) {
      const { cluster, instance } = args;
      const found = await awsQuery(placeOf(context), 'rds', cluster ? 'DescribeDBClusters' : 'DescribeDBInstances', cluster ? { DBClusterIdentifier: cluster } : { DBInstanceIdentifier: instance });
      const present = xmlList(found, cluster ? 'DBClusters' : 'DBInstances')[0];
      if (!present) throw gone(cluster || instance);
      await change(context, args, wanted);
      return { value: xmlText(present, field) };
    },
    undo: async (context, args, kept) => {
      await change(context, args, String(kept.value));
    },
  };
}

type Switch = { on: (context: RepairContext) => Promise<Kept>; off: (context: RepairContext, kept: Kept) => Promise<unknown> };
const ec2Switch = (on: string, input: Record<string, string>, off: string, back: Record<string, string> = {}): Switch => ({
  on: async (context) => {
    await awsQuery(placeOf(context), 'ec2', on, input);
    return {};
  },
  off: (context) => awsQuery(placeOf(context), 'ec2', off, back),
});

const GUARD_SWITCHES: Record<AwsGuardId, Switch> = {
  's3.publicAccess': {
    on: async (context) => {
      const block = await accountBlock(placeOf(context), context.scope.account);
      await accountBlock(placeOf(context), context.scope.account, WHOLE_BLOCK);
      return { block };
    },
    off: (context, { block }) => accountBlock(placeOf(context), context.scope.account, block as PublicBlock | null),
  },
  'ebs.encryption': ec2Switch('EnableEbsEncryptionByDefault', {}, 'DisableEbsEncryptionByDefault'),
  'ebs.snapshots': ec2Switch('EnableSnapshotBlockPublicAccess', { State: 'block-all-sharing' }, 'DisableSnapshotBlockPublicAccess'),
  'ec2.metadata': ec2Switch('ModifyInstanceMetadataDefaults', { HttpTokens: 'required' }, 'ModifyInstanceMetadataDefaults', { HttpTokens: 'no-preference' }),
  'ec2.images': ec2Switch('EnableImageBlockPublicAccess', { ImageBlockPublicAccessState: 'block-new-sharing' }, 'DisableImageBlockPublicAccess'),
};

function guardSwitch(guard: string): Switch {
  if (!Object.hasOwn(GUARD_SWITCHES, guard)) throw gone(guard);
  return GUARD_SWITCHES[guard as AwsGuardId];
}

const metadataOptions = (context: RepairContext, instance: string, HttpTokens: string) => awsQuery(placeOf(context), 'ec2', 'ModifyInstanceMetadataOptions', { InstanceId: instance, HttpTokens, HttpEndpoint: 'enabled' });

async function hubStatus(context: RepairContext, { finding, product }: Record<string, string>, Status: string): Promise<void> {
  const { UnprocessedFindings = [] } = await awsRest<{ UnprocessedFindings?: { ErrorMessage?: string }[] }>(placeOf(context), { host: 'securityhub', method: 'PATCH', path: '/findings/batchupdate', body: { FindingIdentifiers: [{ Id: finding, ProductArn: product }], Workflow: { Status } } });
  if (UnprocessedFindings.length) throw new Error(UnprocessedFindings[0].ErrorMessage ?? 'Security Hub did not take the change.');
}

const guardDuty = (context: RepairContext, { detector, finding }: Record<string, string>, action: 'archive' | 'unarchive') => awsRest(placeOf(context), { host: 'guardduty', method: 'POST', path: `/detector/${encodeURIComponent(detector)}/findings/${action}`, body: { findingIds: [finding] } });

export const AWS_MENDERS = {
  'aws.group.narrow': {
    async apply(context, args, sources) {
      const open = await worldRules(context, args);
      const wanted = open.flatMap((rule, index) => (open.findIndex((other) => other.protocol === rule.protocol && other.from === rule.from && other.to === rule.to) === index ? sources.map((range) => ({ ...rule, v4: isSix(range) ? '' : range, v6: isSix(range) ? range : '' })) : []));
      const added = await allow(context, args.group, wanted);
      try {
        await refuse(context, args.group, open.map((rule) => rule.id));
      } catch (error) {
        if (added.length) await refuse(context, args.group, added).catch(() => undefined);
        throw error;
      }
      return { rules: open, added };
    },
    undo: async (context, { group }, { rules, added }) => {
      await allow(context, group, rules as GroupRule[]);
      if ((added as string[]).length) await refuse(context, group, added as string[]);
    },
  },
  'aws.group.close': {
    async apply(context, args) {
      const open = await worldRules(context, args);
      await refuse(context, args.group, open.map((rule) => rule.id));
      return { rules: open };
    },
    undo: async (context, { group }, { rules }) => {
      await allow(context, group, rules as GroupRule[]);
    },
  },
  'aws.policy.detach': {
    async apply(context, { user, policy }) {
      const { arn } = await awsIdentity(placeOf(context));
      if (arn.includes(':user/') && arnName(arn) === user) throw own(user);
      await awsQuery(placeOf(context), 'iam', 'DetachUserPolicy', { UserName: user, PolicyArn: policy });
      return {};
    },
    undo: async (context, { user, policy }) => {
      await awsQuery(placeOf(context), 'iam', 'AttachUserPolicy', { UserName: user, PolicyArn: policy });
    },
  },
  'aws.key.disable': {
    async apply(context, args) {
      await refuseOwnKey(context, args.key, args.user);
      await keyStatus(context, args, 'Inactive');
      return {};
    },
    undo: async (context, args) => {
      await keyStatus(context, args, 'Active');
    },
  },
  'aws.key.delete': {
    async apply(context, { user, key }) {
      await refuseOwnKey(context, key, user);
      const present = xmlList(await awsQuery(placeOf(context), 'iam', 'ListAccessKeys', { UserName: user }), 'AccessKeyMetadata').find((item) => xmlText(item, 'AccessKeyId') === key);
      if (xmlText(present, 'Status') !== 'Inactive') throw gone(user);
      await awsQuery(placeOf(context), 'iam', 'DeleteAccessKey', { UserName: user, AccessKeyId: key });
      return {};
    },
  },
  'aws.bucket.prevent': {
    async apply(context, { bucket }) {
      const block = await bucketBlock(context.credentialId, bucket);
      await bucketChange(context, bucket, WHOLE_BLOCK);
      return { block };
    },
    undo: async (context, { bucket }, { block }) => {
      await bucketChange(context, bucket, block as PublicBlock | null);
    },
  },
  'aws.db.private': databaseChange('PubliclyAccessible', 'false', true),
  'aws.db.backups': databaseChange('BackupRetentionPeriod', '7', false),
  'aws.db.protect': databaseChange('DeletionProtection', 'true', true),
  'aws.instance.metadata_v2': {
    async apply(context, { instance }) {
      await metadataOptions(context, instance, 'required');
      return {};
    },
    undo: async (context, { instance }) => {
      await metadataOptions(context, instance, 'optional');
    },
  },
  'aws.trail.start': {
    async apply(context, { trail }) {
      await awsJson(placeOf(context), 'trail', 'StartLogging', { Name: trail });
      return {};
    },
  },
  'aws.finding.archive': {
    async apply(context, args) {
      await guardDuty(context, args, 'archive');
      return {};
    },
    undo: async (context, args) => {
      await guardDuty(context, args, 'unarchive');
    },
  },
  'aws.finding.suppress': {
    async apply(context, args) {
      await hubStatus(context, args, 'SUPPRESSED');
      return {};
    },
    undo: (context, args) => hubStatus(context, args, 'NEW'),
  },
  'aws.guard.on': {
    apply: (context, { guard }) => guardSwitch(guard).on(context),
    undo: async (context, { guard }, kept) => {
      await guardSwitch(guard).off(context, kept);
    },
  },
} as const satisfies Record<string, Mender>;
