import { awsPartition } from '../aws/places';
import type { CloudId } from '../providers/registry';

export const RIGHT_AREAS = ['read', 'logs', 'costs', 'change', 'backups', 'secrets', 'security', 'repairs', 'blocking'] as const;
export type RightArea = (typeof RIGHT_AREAS)[number];

/** What a new connection is usually made for; the rest is added when it is wanted. */
export const FIRST_AREAS: readonly RightArea[] = ['read', 'logs'];

type Actions = Readonly<Record<string, string>>;

const AWS_ACTIONS: Record<RightArea, Actions> = {
  read: {
    cloudwatch: 'GetMetricData ListMetrics',
    ec2: 'DescribeInstances DescribeInstanceStatus DescribeInstanceTypes DescribeVolumes DescribeNetworkInterfaces',
    ecs: 'ListClusters ListServices ListTasks ListTaskDefinitions DescribeClusters DescribeServices DescribeTasks DescribeTaskDefinition',
    'application-autoscaling': 'DescribeScalableTargets',
    elasticloadbalancing: 'DescribeListeners DescribeLoadBalancers DescribeTargetGroups',
    events: 'DescribeRule ListRuleNamesByTarget ListTargetsByRule',
    scheduler: 'ListSchedules GetSchedule',
    lambda: 'ListFunctions GetFunction GetFunctionConfiguration ListFunctionUrlConfigs ListProvisionedConcurrencyConfigs ListVersionsByFunction ListAliases',
    rds: 'DescribeDBInstances DescribeDBClusters',
    elasticache: 'DescribeCacheClusters DescribeCacheParameters DescribeReplicationGroups DescribeServerlessCaches',
    eks: 'ListClusters DescribeCluster',
    cloudtrail: 'LookupEvents',
  },
  logs: { logs: 'DescribeLogGroups DescribeLogStreams FilterLogEvents', rds: 'DescribeDBLogFiles DownloadDBLogFilePortion', ec2: 'GetConsoleOutput' },
  costs: { ce: 'GetCostAndUsage GetCostAndUsageWithResources', ec2: 'DescribeInstances DescribeVolumes DescribeAddresses' },
  change: {
    ecs: 'RegisterTaskDefinition UpdateService RunTask StopTask',
    'application-autoscaling': 'RegisterScalableTarget',
    lambda: 'UpdateFunctionConfiguration UpdateFunctionCode PublishVersion UpdateAlias',
    events: 'EnableRule DisableRule',
    scheduler: 'UpdateSchedule',
  },
  backups: {
    ec2: 'DescribeVolumes DescribeSnapshots CreateSnapshot CreateSnapshots DeleteSnapshot CreateTags',
    rds: 'DescribeDBSnapshots DescribeDBClusterSnapshots CreateDBSnapshot CreateDBClusterSnapshot DeleteDBSnapshot DeleteDBClusterSnapshot AddTagsToResource',
    elasticache: 'DescribeSnapshots DescribeServerlessCacheSnapshots CreateSnapshot CreateServerlessCacheSnapshot DeleteSnapshot DeleteServerlessCacheSnapshot AddTagsToResource',
    s3: 'ListAllMyBuckets',
  },
  secrets: {
    secretsmanager: 'ListSecrets GetSecretValue CreateSecret PutSecretValue DeleteSecret RestoreSecret TagResource',
    ssm: 'DescribeParameters GetParameter GetParameters PutParameter DeleteParameters AddTagsToResource',
  },
  security: {
    iam: 'GenerateCredentialReport GetCredentialReport GetGroup GetInstanceProfile ListAccessKeys ListAttachedRolePolicies ListEntitiesForPolicy ListRoles',
    ec2: 'DescribeInstances DescribeNetworkInterfaces DescribeSecurityGroups DescribeSecurityGroupRules GetEbsEncryptionByDefault GetImageBlockPublicAccessState GetInstanceMetadataDefaults GetSnapshotBlockPublicAccessState',
    s3: 'ListAllMyBuckets GetAccountPublicAccessBlock GetBucketPublicAccessBlock GetBucketPolicyStatus GetBucketAcl',
    rds: 'DescribeDBInstances DescribeDBClusters',
    eks: 'ListClusters DescribeCluster',
    cloudtrail: 'DescribeTrails GetTrailStatus LookupEvents',
    guardduty: 'ListDetectors ListFindings GetFindings',
    securityhub: 'GetFindings',
    secretsmanager: 'ListSecrets',
    ssm: 'DescribeParameters',
  },
  repairs: {
    ec2: 'AuthorizeSecurityGroupIngress RevokeSecurityGroupIngress ModifyInstanceMetadataOptions ModifyInstanceMetadataDefaults EnableEbsEncryptionByDefault DisableEbsEncryptionByDefault EnableSnapshotBlockPublicAccess DisableSnapshotBlockPublicAccess EnableImageBlockPublicAccess DisableImageBlockPublicAccess',
    iam: 'AttachUserPolicy DetachUserPolicy UpdateAccessKey DeleteAccessKey',
    s3: 'PutAccountPublicAccessBlock PutBucketPublicAccessBlock',
    rds: 'ModifyDBInstance ModifyDBCluster',
    cloudtrail: 'StartLogging',
    guardduty: 'ArchiveFindings UnarchiveFindings',
    securityhub: 'BatchUpdateFindings',
  },
  blocking: { wafv2: 'ListWebACLs GetWebACL UpdateWebACL ListIPSets GetIPSet CreateIPSet UpdateIPSet DeleteIPSet', ec2: 'DescribeNetworkAcls CreateNetworkAclEntry DeleteNetworkAclEntry' },
};

const BUCKET_ACTIONS = ['s3:ListBucket', 's3:GetObject', 's3:PutObject', 's3:DeleteObject', 's3:AbortMultipartUpload'];
/** The services wizmoni may hand a role to: a new task keeps the roles of the old one, a schedule keeps its own. */
const ROLE_TAKERS = ['ecs-tasks.amazonaws.com', 'scheduler.amazonaws.com'];

const AZURE_ACTIONS: Record<RightArea, { actions: readonly string[]; data?: readonly string[] }> = {
  read: { actions: ['*/read', 'Microsoft.ContainerService/managedClusters/listClusterUserCredential/action', 'Microsoft.Web/sites/config/list/action', 'Microsoft.Web/sites/slots/config/list/action'] },
  logs: { actions: ['*/read', 'Microsoft.OperationalInsights/workspaces/query/read', 'Microsoft.Web/sites/containerlogs/action', 'Microsoft.Web/sites/slots/containerlogs/action'] },
  costs: { actions: ['*/read', 'Microsoft.CostManagement/query/action'] },
  change: {
    actions: [
      '*/read',
      'Microsoft.App/containerApps/write',
      'Microsoft.App/containerApps/listSecrets/action',
      'Microsoft.App/containerApps/revisions/activate/action',
      'Microsoft.App/containerApps/revisions/deactivate/action',
      'Microsoft.App/containerApps/revisions/restart/action',
      'Microsoft.App/jobs/write',
      'Microsoft.App/jobs/listSecrets/action',
      'Microsoft.App/jobs/start/action',
      'Microsoft.App/jobs/stop/action',
      'Microsoft.App/jobs/stop/execution/action',
      'Microsoft.App/managedEnvironments/join/action',
      'Microsoft.Web/serverfarms/write',
      'Microsoft.Web/sites/config/list/action',
      'Microsoft.Web/sites/config/write',
      'Microsoft.Web/sites/restart/action',
      'Microsoft.Web/sites/start/action',
      'Microsoft.Web/sites/stop/action',
      'Microsoft.Web/sites/slotsswap/action',
      'Microsoft.Web/sites/slots/config/list/action',
      'Microsoft.Web/sites/slots/config/write',
      'Microsoft.Web/sites/slots/restart/action',
      'Microsoft.Web/sites/slots/start/action',
      'Microsoft.Web/sites/slots/stop/action',
      'Microsoft.Web/sites/slots/slotsswap/action',
    ],
  },
  backups: {
    actions: ['*/read', 'Microsoft.Compute/disks/beginGetAccess/action', 'Microsoft.Compute/snapshots/write', 'Microsoft.Compute/snapshots/delete', 'Microsoft.DBforPostgreSQL/flexibleServers/backups/write', 'Microsoft.DBforPostgreSQL/flexibleServers/backups/delete'],
    data: ['read', 'write', 'add/action', 'delete'].map((right) => `Microsoft.Storage/storageAccounts/blobServices/containers/blobs/${right}`),
  },
  secrets: { actions: ['Microsoft.KeyVault/vaults/read'], data: ['readMetadata/action', 'getSecret/action', 'setSecret/action', 'update/action', 'recover/action', 'delete'].map((right) => `Microsoft.KeyVault/vaults/secrets/${right}`) },
  security: { actions: ['*/read', 'Microsoft.Web/sites/config/list/action', 'Microsoft.Web/sites/slots/config/list/action'], data: ['Microsoft.KeyVault/vaults/secrets/readMetadata/action'] },
  repairs: {
    actions: [
      '*/read',
      'Microsoft.Network/networkSecurityGroups/securityRules/write',
      'Microsoft.Authorization/roleAssignments/write',
      'Microsoft.Authorization/roleAssignments/delete',
      'Microsoft.Storage/storageAccounts/write',
      'Microsoft.DBforPostgreSQL/flexibleServers/firewallRules/write',
      'Microsoft.DBforPostgreSQL/flexibleServers/firewallRules/delete',
      'Microsoft.Web/sites/write',
      'Microsoft.Security/locations/alerts/dismiss/action',
      'Microsoft.Security/locations/alerts/activate/action',
    ],
  },
  blocking: { actions: ['*/read', 'Microsoft.Network/networkSecurityGroups/securityRules/write', 'Microsoft.Network/networkSecurityGroups/securityRules/delete', 'Microsoft.Network/ApplicationGatewayWebApplicationFirewallPolicies/write', 'Microsoft.Network/frontDoorWebApplicationFirewallPolicies/write'] },
};

const GOOGLE_ROLES: Record<RightArea, readonly string[]> = {
  read: ['run.viewer', 'compute.viewer', 'cloudsql.viewer', 'redis.viewer', 'container.clusterViewer', 'cloudscheduler.viewer', 'monitoring.viewer', 'logging.viewer'],
  logs: ['logging.viewer'],
  costs: ['bigquery.jobUser', 'bigquery.dataViewer', 'compute.viewer', 'monitoring.viewer'],
  change: ['run.developer', 'iam.serviceAccountUser', 'cloudscheduler.admin'],
  backups: ['compute.storageAdmin', 'cloudsql.admin', 'redis.editor', 'storage.objectAdmin'],
  secrets: ['secretmanager.admin'],
  security: ['iam.securityReviewer', 'securitycenter.findingsViewer', 'recommender.iamViewer', 'orgpolicy.policyViewer', 'logging.viewer'],
  repairs: ['compute.securityAdmin', 'resourcemanager.projectIamAdmin', 'iam.serviceAccountAdmin', 'iam.serviceAccountKeyAdmin', 'serviceusage.apiKeysAdmin', 'storage.admin', 'cloudsql.editor', 'container.clusterAdmin', 'securitycenter.findingsStateSetter', 'securitycenter.findingsMuteSetter'],
  blocking: ['compute.securityAdmin'],
};
/** Rules of an organization cannot be set with a role on one project. */
const ON_ORGANIZATION: Partial<Record<RightArea, readonly string[]>> = { repairs: ['orgpolicy.policyAdmin'] };

const inOrder = (areas: readonly RightArea[]): RightArea[] => RIGHT_AREAS.filter((area) => areas.includes(area));
const unique = (values: readonly string[]): string[] => [...new Set(values)];

export const awsActions = (area: RightArea): string[] => Object.entries(AWS_ACTIONS[area]).flatMap(([service, names]) => names.split(' ').map((name) => `${service}:${name}`));

export interface AwsStatement {
  Sid: string;
  Effect: 'Allow';
  Action: string | string[];
  Resource: string | string[];
  Condition?: Record<string, Record<string, string[]>>;
}

/** An IAM policy with the rights of the chosen areas; an action two areas share is named once. */
export function awsPolicy(areas: readonly RightArea[], place: { region?: string; bucket?: string } = {}): { Version: string; Statement: AwsStatement[] } {
  const partition = awsPartition(place.region ?? '');
  const seen = new Set<string>();
  const Statement = inOrder(areas).flatMap((area): AwsStatement[] => {
    const fresh = awsActions(area).filter((action) => !seen.has(action) && seen.add(action));
    const Sid = `${area[0].toUpperCase()}${area.slice(1)}`;
    const bucket = `arn:${partition}:s3:::${place.bucket || 'YOUR_BUCKET'}`;
    return [
      ...(fresh.length ? [{ Sid, Effect: 'Allow' as const, Action: fresh, Resource: '*' }] : []),
      ...(area === 'change' ? [{ Sid: `${Sid}Roles`, Effect: 'Allow' as const, Action: 'iam:PassRole', Resource: '*', Condition: { StringEquals: { 'iam:PassedToService': ROLE_TAKERS } } }] : []),
      ...(area === 'backups' ? [{ Sid: `${Sid}Bucket`, Effect: 'Allow' as const, Action: BUCKET_ACTIONS, Resource: [bucket, `${bucket}/*`] }] : []),
    ];
  });
  return { Version: '2012-10-17', Statement };
}

export interface AzureRole {
  Name: string;
  IsCustom: true;
  Description: string;
  Actions: string[];
  NotActions: string[];
  DataActions: string[];
  NotDataActions: string[];
  AssignableScopes: string[];
}

/** A role of one's own for Azure: every read, and only the changes the chosen areas make. */
export function azureRole(areas: readonly RightArea[], subscription: string): AzureRole {
  const chosen = inOrder(areas).map((area) => AZURE_ACTIONS[area]);
  const all = unique(chosen.flatMap((item) => item.actions));
  const reads = all.includes('*/read');
  return {
    Name: 'wizmoni',
    IsCustom: true,
    Description: 'What wizmoni does with this subscription.',
    Actions: all.filter((action) => action === '*/read' || !reads || !action.endsWith('/read')),
    NotActions: [],
    DataActions: unique(chosen.flatMap((item) => item.data ?? [])),
    NotDataActions: [],
    AssignableScopes: [`/subscriptions/${subscription || 'YOUR_SUBSCRIPTION'}`],
  };
}

export const googleRoles = (areas: readonly RightArea[]): string[] => unique(inOrder(areas).flatMap((area) => GOOGLE_ROLES[area])).map((role) => `roles/${role}`);
export const organizationRoles = (areas: readonly RightArea[]): string[] => unique(inOrder(areas).flatMap((area) => ON_ORGANIZATION[area] ?? [])).map((role) => `roles/${role}`);

export interface RightsPlace {
  region?: string;
  bucket?: string;
  subscription?: string;
  project?: string;
  /** Who the connection signs in as: a service account, an application or a user of IAM. */
  who?: string;
}

export interface RightsFile {
  name: string;
  lang: 'json' | 'bash';
  code: string;
}

const plain = /^[\w@%+=:,./-]+$/;
const quoted = (value: string): string => (plain.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`);
const lines = (...text: string[]): string => text.join('\n');

/** What to run, and the file that goes with it, to give a connection the rights of the chosen areas. */
export function rightsFiles(cloud: CloudId, areas: readonly RightArea[], place: RightsPlace = {}): RightsFile[] {
  if (!areas.length) return [];
  if (cloud === 'aws') {
    const partition = awsPartition(place.region ?? '');
    const commands = lines('aws iam create-policy --policy-name wizmoni --policy-document file://policy.json', `aws iam attach-user-policy --user-name ${quoted(place.who || 'YOUR_USER')} --policy-arn arn:${partition}:iam::YOUR_ACCOUNT:policy/wizmoni`);
    return [
      { name: 'policy.json', lang: 'json', code: JSON.stringify(awsPolicy(areas, place), null, 2) },
      { name: 'aws', lang: 'bash', code: commands },
    ];
  }
  if (cloud === 'azure') {
    const subscription = place.subscription || 'YOUR_SUBSCRIPTION';
    const commands = lines('az role definition create --role-definition role.json', `az role assignment create --assignee ${quoted(place.who || 'YOUR_APPLICATION')} --role wizmoni --scope ${quoted(`/subscriptions/${subscription}`)}`);
    return [
      { name: 'role.json', lang: 'json', code: JSON.stringify(azureRole(areas, subscription), null, 2) },
      { name: 'az', lang: 'bash', code: commands },
    ];
  }
  const member = `--member=${quoted(`serviceAccount:${place.who || 'YOUR_SERVICE_ACCOUNT'}`)}`;
  const bind = (at: string, role: string) => `gcloud ${at} ${member} --role=${role} --condition=None`;
  const project = quoted(place.project || 'YOUR_PROJECT');
  return [{ name: 'gcloud', lang: 'bash', code: lines(...googleRoles(areas).map((role) => bind(`projects add-iam-policy-binding ${project}`, role)), ...organizationRoles(areas).map((role) => bind('organizations add-iam-policy-binding YOUR_ORGANIZATION', role))) }];
}
