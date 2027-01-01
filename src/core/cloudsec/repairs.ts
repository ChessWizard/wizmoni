import type { CloudScope, Repair } from './model';

/** What a repair is called and what it warns about; the same words serve every cloud that does the same thing. */
export const REPAIR_WORDS = [
  'door.narrow',
  'door.close',
  'role.remove',
  'role.replace',
  'key.disable',
  'key.delete',
  'account.disable',
  'apikey.delete',
  'storage.private',
  'storage.tls',
  'db.close',
  'db.private',
  'db.tls',
  'db.backups',
  'db.backups_window',
  'db.protect',
  'cluster.abac_off',
  'machine.metadata',
  'trail.start',
  'app.https',
  'finding.close',
  'finding.hide',
  'guard.on',
] as const;
export type RepairWords = (typeof REPAIR_WORDS)[number];

interface RepairFacts {
  words: RepairWords;
  /** The right the connection needs. */
  needs: string;
  /** Putting it back is possible from the panel. */
  undo: boolean;
  /** Addresses have to be entered first. */
  asks?: 'sources';
  /** Something that runs may stop working. */
  care?: boolean;
}

export const REPAIRS = {
  'gcp.firewall.narrow': { words: 'door.narrow', needs: 'compute.firewalls.update', undo: true, asks: 'sources', care: true },
  'gcp.firewall.disable': { words: 'door.close', needs: 'compute.firewalls.update', undo: true, care: true },
  'gcp.iam.remove': { words: 'role.remove', needs: 'resourcemanager.projects.setIamPolicy', undo: true, care: true },
  'gcp.iam.replace': { words: 'role.replace', needs: 'resourcemanager.projects.setIamPolicy', undo: true, care: true },
  'gcp.key.disable': { words: 'key.disable', needs: 'iam.serviceAccountKeys.disable', undo: true, care: true },
  'gcp.key.delete': { words: 'key.delete', needs: 'iam.serviceAccountKeys.delete', undo: false },
  'gcp.account.disable': { words: 'account.disable', needs: 'iam.serviceAccounts.disable', undo: true, care: true },
  'gcp.apikey.delete': { words: 'apikey.delete', needs: 'apikeys.keys.delete', undo: true, care: true },
  'gcp.bucket.prevent': { words: 'storage.private', needs: 'storage.buckets.update', undo: true, care: true },
  'gcp.sql.close': { words: 'db.close', needs: 'cloudsql.instances.update', undo: true, care: true },
  'gcp.sql.tls': { words: 'db.tls', needs: 'cloudsql.instances.update', undo: true, care: true },
  'gcp.sql.backups': { words: 'db.backups', needs: 'cloudsql.instances.update', undo: true },
  'gcp.sql.protect': { words: 'db.protect', needs: 'cloudsql.instances.update', undo: true },
  'gcp.cluster.abac_off': { words: 'cluster.abac_off', needs: 'container.clusters.update', undo: true, care: true },
  'gcp.finding.close': { words: 'finding.close', needs: 'securitycenter.findings.setState', undo: true },
  'gcp.finding.mute': { words: 'finding.hide', needs: 'securitycenter.findings.setMute', undo: true },
  'gcp.guard.on': { words: 'guard.on', needs: 'orgpolicy.policies.update', undo: true, care: true },
  'aws.group.narrow': { words: 'door.narrow', needs: 'ec2:AuthorizeSecurityGroupIngress, ec2:RevokeSecurityGroupIngress', undo: true, asks: 'sources', care: true },
  'aws.group.close': { words: 'door.close', needs: 'ec2:RevokeSecurityGroupIngress', undo: true, care: true },
  'aws.policy.detach': { words: 'role.remove', needs: 'iam:DetachUserPolicy', undo: true, care: true },
  'aws.key.disable': { words: 'key.disable', needs: 'iam:UpdateAccessKey', undo: true, care: true },
  'aws.key.delete': { words: 'key.delete', needs: 'iam:DeleteAccessKey', undo: false },
  'aws.bucket.prevent': { words: 'storage.private', needs: 's3:PutBucketPublicAccessBlock', undo: true, care: true },
  'aws.db.private': { words: 'db.private', needs: 'rds:ModifyDBInstance', undo: true, care: true },
  'aws.db.backups': { words: 'db.backups_window', needs: 'rds:ModifyDBInstance, rds:ModifyDBCluster', undo: true },
  'aws.db.protect': { words: 'db.protect', needs: 'rds:ModifyDBInstance, rds:ModifyDBCluster', undo: true },
  'aws.instance.metadata_v2': { words: 'machine.metadata', needs: 'ec2:ModifyInstanceMetadataOptions', undo: true, care: true },
  'aws.trail.start': { words: 'trail.start', needs: 'cloudtrail:StartLogging', undo: false },
  'aws.finding.archive': { words: 'finding.hide', needs: 'guardduty:ArchiveFindings', undo: true },
  'aws.finding.suppress': { words: 'finding.hide', needs: 'securityhub:BatchUpdateFindings', undo: true },
  'aws.guard.on': { words: 'guard.on', needs: 's3:PutAccountPublicAccessBlock, ec2:EnableEbsEncryptionByDefault, ec2:ModifyInstanceMetadataDefaults, ec2:EnableSnapshotBlockPublicAccess, ec2:EnableImageBlockPublicAccess', undo: true, care: true },
  'azure.nsg.narrow': { words: 'door.narrow', needs: 'Microsoft.Network/networkSecurityGroups/securityRules/write', undo: true, asks: 'sources', care: true },
  'azure.nsg.deny': { words: 'door.close', needs: 'Microsoft.Network/networkSecurityGroups/securityRules/write', undo: true, care: true },
  'azure.role.remove': { words: 'role.remove', needs: 'Microsoft.Authorization/roleAssignments/delete', undo: true, care: true },
  'azure.storage.private': { words: 'storage.private', needs: 'Microsoft.Storage/storageAccounts/write', undo: true, care: true },
  'azure.storage.tls': { words: 'storage.tls', needs: 'Microsoft.Storage/storageAccounts/write', undo: true, care: true },
  'azure.db.close': { words: 'db.close', needs: 'Microsoft.DBforPostgreSQL/flexibleServers/firewallRules/delete', undo: true, care: true },
  'azure.app.https': { words: 'app.https', needs: 'Microsoft.Web/sites/write', undo: true },
  'azure.alert.dismiss': { words: 'finding.hide', needs: 'Microsoft.Security/locations/alerts/dismiss/action', undo: true },
} as const satisfies Record<string, RepairFacts>;
export type RepairId = keyof typeof REPAIRS;

export const isRepairId = (value: string): value is RepairId => Object.hasOwn(REPAIRS, value);
export const repairFacts = (id: RepairId): RepairFacts => REPAIRS[id];

const plain = /^[\w@%+=:,./-]+$/;
const q = (value: string): string => (plain.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`);
const YOURS = 'YOUR_ADDRESS/32';

const AWS_GUARDS: Record<string, (scope: CloudScope) => string> = {
  's3.publicAccess': ({ account }) => `aws s3control put-public-access-block --account-id ${q(account)} --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true`,
  'ebs.encryption': () => 'aws ec2 enable-ebs-encryption-by-default',
  'ebs.snapshots': () => 'aws ec2 enable-snapshot-block-public-access --state block-all-sharing',
  'ec2.metadata': () => 'aws ec2 modify-instance-metadata-defaults --http-tokens required',
  'ec2.images': () => 'aws ec2 enable-image-block-public-access --image-block-public-access-state block-new-sharing',
};

/** What a scan keeps of a repair, so that its command can be written, and quoted, whenever it is shown. */
export interface NotedRepair extends Omit<CloudScope, 'cloud'> {
  id: string;
  args: Record<string, string>;
}

/** The same repair for a terminal, for connections that may only read. */
export function repairCommand(scope: CloudScope, { id, args }: Repair): string {
  const project = `--project=${q(scope.account)}`;
  const region = scope.region ? ` --region ${q(scope.region)}` : '';
  const [cloud] = id.split('.');
  const aws = (rest: string): string => `aws ${rest}${/^(?:iam|s3api|s3control)\b/.test(rest) ? '' : region}`;
  switch (id) {
    case 'gcp.firewall.narrow':
      return `gcloud compute firewall-rules update ${q(args.rule)} ${project} --source-ranges=${YOURS}`;
    case 'gcp.firewall.disable':
      return `gcloud compute firewall-rules update ${q(args.rule)} ${project} --disabled`;
    case 'gcp.iam.remove':
    case 'gcp.iam.replace': {
      const condition = args.condition ? '--all' : '--condition=None';
      return [...(args.instead ? args.instead.split(',').map((role) => `gcloud projects add-iam-policy-binding ${q(scope.account)} --member=${q(args.member)} --role=${q(role)} --condition=None`) : []), `gcloud projects remove-iam-policy-binding ${q(scope.account)} --member=${q(args.member)} --role=${q(args.role)} ${condition}`].join('\n');
    }
    case 'gcp.key.disable':
    case 'gcp.key.delete':
      return `gcloud iam service-accounts keys ${id === 'gcp.key.delete' ? 'delete' : 'disable'} ${q(args.key)} --iam-account=${q(args.account)} ${project}`;
    case 'gcp.account.disable':
      return `gcloud iam service-accounts disable ${q(args.account)} ${project}`;
    case 'gcp.apikey.delete':
      return `gcloud services api-keys delete ${q(args.key)} ${project} --location=global`;
    case 'gcp.bucket.prevent':
      return `gcloud storage buckets update ${q(`gs://${args.bucket}`)} --public-access-prevention`;
    case 'gcp.sql.close':
      return `gcloud sql instances patch ${q(args.instance)} ${project} --authorized-networks=${YOURS}`;
    case 'gcp.sql.tls':
      return `gcloud sql instances patch ${q(args.instance)} ${project} --ssl-mode=ENCRYPTED_ONLY`;
    case 'gcp.sql.backups':
      return `gcloud sql instances patch ${q(args.instance)} ${project} --backup-start-time=03:00`;
    case 'gcp.sql.protect':
      return `gcloud sql instances patch ${q(args.instance)} ${project} --deletion-protection`;
    case 'gcp.cluster.abac_off':
      return `gcloud container clusters update ${q(args.cluster)} ${project} --location=${q(args.location)} --no-enable-legacy-authorization`;
    case 'gcp.finding.close':
    case 'gcp.finding.mute': {
      const [, source = '-', location = 'global', finding = ''] = /sources\/([^/]+)(?:\/locations\/([^/]+))?\/findings\/([^/]+)$/.exec(args.finding) ?? [];
      return id === 'gcp.finding.mute' ? `gcloud scc findings set-mute ${q(finding)} ${project} --source=${q(source)} --location=${q(location)} --mute=MUTED` : `gcloud scc findings update ${q(finding)} ${project} --source=${q(source)} --location=${q(location)} --state=INACTIVE`;
    }
    case 'gcp.guard.on':
      return `gcloud resource-manager org-policies enable-enforce ${q(args.guard)} ${project}`;
    case 'aws.group.narrow':
      return aws(`ec2 authorize-security-group-ingress --group-id ${q(args.group)} --protocol tcp --port YOUR_PORT --cidr ${YOURS}`);
    case 'aws.group.close':
      return args.rules
        .split(',')
        .map((rule) => aws(`ec2 revoke-security-group-ingress --group-id ${q(args.group)} --security-group-rule-ids ${q(rule)}`))
        .join('\n');
    case 'aws.policy.detach':
      return `aws iam detach-user-policy --user-name ${q(args.user)} --policy-arn ${q(args.policy)}`;
    case 'aws.key.disable':
      return `aws iam update-access-key --user-name ${q(args.user)} --access-key-id ${q(args.key)} --status Inactive`;
    case 'aws.key.delete':
      return `aws iam delete-access-key --user-name ${q(args.user)} --access-key-id ${q(args.key)}`;
    case 'aws.bucket.prevent':
      return `aws s3api put-public-access-block --bucket ${q(args.bucket)} --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true`;
    case 'aws.db.private':
      return aws(`rds modify-db-instance --db-instance-identifier ${q(args.instance)} --no-publicly-accessible --apply-immediately`);
    case 'aws.db.backups':
    case 'aws.db.protect': {
      const change = id === 'aws.db.backups' ? '--backup-retention-period 7' : '--deletion-protection';
      return aws(`rds ${args.cluster ? `modify-db-cluster --db-cluster-identifier ${q(args.cluster)}` : `modify-db-instance --db-instance-identifier ${q(args.instance)}`} ${change}${id === 'aws.db.protect' ? ' --apply-immediately' : ''}`);
    }
    case 'aws.instance.metadata_v2':
      return aws(`ec2 modify-instance-metadata-options --instance-id ${q(args.instance)} --http-tokens required --http-endpoint enabled`);
    case 'aws.trail.start':
      return aws(`cloudtrail start-logging --name ${q(args.trail)}`);
    case 'aws.finding.archive':
      return aws(`guardduty archive-findings --detector-id ${q(args.detector)} --finding-ids ${q(args.finding)}`);
    case 'aws.finding.suppress':
      return aws(`securityhub batch-update-findings --finding-identifiers ${q(`Id=${args.finding},ProductArn=${args.product}`)} --workflow Status=SUPPRESSED`);
    case 'aws.guard.on':
      return `${AWS_GUARDS[args.guard]?.(scope) ?? ''}${args.guard.startsWith('s3.') ? '' : region}`;
    case 'azure.nsg.narrow':
      return `az network nsg rule update --ids ${q(args.rule)} --source-address-prefixes ${YOURS}`;
    case 'azure.nsg.deny':
      return `az network nsg rule update --ids ${q(args.rule)} --access Deny`;
    case 'azure.role.remove':
      return `az role assignment delete --ids ${q(args.assignment)}`;
    case 'azure.storage.private':
      return `az storage account update --ids ${q(args.account)} --allow-blob-public-access false`;
    case 'azure.storage.tls':
      return `az storage account update --ids ${q(args.account)} --https-only true --min-tls-version TLS1_2`;
    case 'azure.db.close':
      return `az resource delete --ids ${q(args.rule)}`;
    case 'azure.app.https':
      return `az webapp update --ids ${q(args.app)} --https-only true`;
    case 'azure.alert.dismiss':
      return `az rest --method post --url ${q(`https://management.azure.com${args.alert}/dismiss?api-version=2022-01-01`)}`;
    default:
      return cloud;
  }
}

export function notedCommand(cloud: CloudScope['cloud'], value: unknown): string {
  const { id, args, account, region } = (value ?? {}) as Partial<NotedRepair>;
  return typeof id === 'string' && isRepairId(id) && args ? repairCommand({ cloud, account: account ?? '', region: region ?? '' }, { id, args }) : '';
}
