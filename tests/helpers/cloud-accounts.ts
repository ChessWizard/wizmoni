import type { CloudAnswer, CloudCall } from './fake-cloud';
import { AZURE } from './fake-cloud';

export type Answers = (call: CloudCall) => CloudAnswer | undefined;

const DAY = 86_400_000;
export const daysAgo = (days: number, now = Date.now()): string => new Date(now - days * DAY).toISOString();

const page = (value: unknown): CloudAnswer => ({ json: value });

/** A Google Cloud project with one weakness of nearly every kind. */
export const GOOGLE_PROJECT = 'acme-shop';
export const googleAccount: Answers = ({ url, method }) => {
  const path = decodeURIComponent(url.pathname);
  if (path.endsWith('/token')) return page({ access_token: 'token-for-tests', expires_in: 3600 });
  if (path.endsWith(':getIamPolicy')) return page({ etag: 'e1', bindings: [{ role: 'roles/run.invoker', members: ['allUsers'] }, { role: 'roles/editor', members: ['serviceAccount:ci@acme-shop.iam.gserviceaccount.com'] }] });
  if (path.endsWith('/sources/-/findings')) return page({ listFindingsResults: [{ finding: { name: 'projects/1/sources/2/locations/global/findings/f1', category: 'OPEN_FIREWALL', severity: 'HIGH', findingClass: 'MISCONFIGURATION' }, resource: { displayName: 'allow-all' } }] });
  if (path.includes('/recommenders/')) return page({ recommendations: [] });
  if (path.includes('/insightTypes/')) return page({ insights: [{ insightSubtype: 'SERVICE_ACCOUNT_USAGE', observationPeriod: '7776000s', content: { email: 'old@acme-shop.iam.gserviceaccount.com' } }] });
  if (path.endsWith('/serviceAccounts')) return page({ accounts: [{ email: 'ci@acme-shop.iam.gserviceaccount.com' }, { email: 'old@acme-shop.iam.gserviceaccount.com' }] });
  if (path.endsWith('ci@acme-shop.iam.gserviceaccount.com/keys')) return page({ keys: [{ name: 'projects/acme-shop/serviceAccounts/ci/keys/aaaabbbbcccc', validAfterTime: daysAgo(200) }] });
  if (path.endsWith('/keys') && path.includes('/serviceAccounts/')) return page({});
  if (path.endsWith('/timeSeries')) return page({ timeSeries: [{ metric: { labels: { key_id: 'aaaabbbbcccc' } }, points: [{ value: { int64Value: '7' } }] }] });
  if (path.endsWith('/locations/global/keys')) return page({ keys: [{ name: 'projects/1/locations/global/keys/k1', displayName: 'Maps' }] });
  if (path.endsWith('/global/firewalls') && method === 'GET') return page({ items: [{ name: 'allow-db', network: 'https://x/global/networks/default', sourceRanges: ['0.0.0.0/0'], allowed: [{ IPProtocol: 'tcp', ports: ['5432'] }] }] });
  if (path.endsWith('/aggregated/instances')) return page({ items: { 'zones/europe-west1-b': { instances: [{ name: 'db-1', zone: 'https://x/zones/europe-west1-b', networkInterfaces: [{ network: 'https://x/global/networks/default', accessConfigs: [{ natIP: '198.51.100.7' }] }] }] } } });
  if (path === '/storage/v1/b') return page({ items: [{ name: 'acme-files', iamConfiguration: { uniformBucketLevelAccess: { enabled: true } } }] });
  if (path === '/storage/v1/b/acme-files/iam') return page({ bindings: [{ role: 'roles/storage.objectViewer', members: ['allUsers'] }] });
  if (path.endsWith('/projects/acme-shop/instances')) return page({ items: [{ name: 'shop', region: 'europe-west1', settings: { ipConfiguration: { ipv4Enabled: true, sslMode: 'ENCRYPTED_ONLY', authorizedNetworks: [{ value: '0.0.0.0/0' }] }, backupConfiguration: { enabled: true }, deletionProtectionEnabled: true } }] });
  if (path.endsWith('/locations/-/clusters')) return page({ clusters: [{ name: 'shop', location: 'europe-west1' }] });
  if (path.endsWith(':getEffectivePolicy')) return page({ spec: { rules: [{ enforce: path.includes('requireShieldedVm') }] } });
  return undefined;
};

const xml = (action: string, result: string): CloudAnswer => ({ xml: `<${action}Response><${action}Result>${result}</${action}Result></${action}Response>` });
const ec2 = (action: string, result: string): CloudAnswer => ({ xml: `<${action}Response>${result}</${action}Response>` });

export const AWS_ACCOUNT_ID = '123456789012';
export const AWS_REGION = 'eu-central-1';
const REPORT_HEAD = 'user,arn,user_creation_time,password_enabled,password_last_used,password_last_changed,password_next_rotation,mfa_active,access_key_1_active,access_key_1_last_rotated,access_key_1_last_used_date,access_key_1_last_used_region,access_key_1_last_used_service,access_key_2_active,access_key_2_last_rotated,access_key_2_last_used_date,access_key_2_last_used_region,access_key_2_last_used_service';
const KEY_MADE = daysAgo(200);
export const OLD_KEY = `AKIA${'DEPLOYKEY'.repeat(2).slice(0, 16)}`;
const reportLine = (user: string, password: boolean, mfa: boolean, made = '') => [user, `arn:aws:iam::${AWS_ACCOUNT_ID}:user/${user}`, KEY_MADE, password, 'N/A', 'N/A', 'N/A', mfa, Boolean(made), made || 'N/A', made ? daysAgo(1) : 'N/A', 'N/A', 'N/A', false, 'N/A', 'N/A', 'N/A', 'N/A'].join(',');

/** An AWS account with one weakness of nearly every kind. */
export const awsAccount: Answers = ({ url, action, method }) => {
  const [service] = url.hostname.split('.');
  if (action === 'GetCallerIdentity') return xml(action, `<Arn>arn:aws:iam::${AWS_ACCOUNT_ID}:user/wizmoni</Arn><Account>${AWS_ACCOUNT_ID}</Account>`);
  if (action === 'GenerateCredentialReport') return xml(action, '<State>COMPLETE</State>');
  if (action === 'GetCredentialReport') return xml(action, `<Content>${Buffer.from([REPORT_HEAD, reportLine('<root_account>', true, false), reportLine('wizard', true, false), reportLine('deploy', false, false, KEY_MADE)].join('\n')).toString('base64')}</Content>`);
  if (action === 'ListEntitiesForPolicy') return xml(action, '<PolicyUsers><member><UserName>deploy</UserName></member></PolicyUsers><PolicyGroups><member><GroupName>admins</GroupName></member></PolicyGroups>');
  if (action === 'GetGroup') return xml(action, '<Users><member><UserName>wizard</UserName></member></Users><IsTruncated>false</IsTruncated>');
  if (action === 'ListRoles') return xml(action, '<Roles></Roles><IsTruncated>false</IsTruncated>');
  if (action === 'ListAccessKeys') return xml(action, `<AccessKeyMetadata><member><AccessKeyId>${OLD_KEY}</AccessKeyId><Status>Active</Status><CreateDate>${KEY_MADE}</CreateDate></member></AccessKeyMetadata>`);
  if (action === 'DescribeSecurityGroups') return ec2(action, '<securityGroupInfo><item><groupId>sg-1</groupId><groupName>db</groupName><vpcId>vpc-1</vpcId></item></securityGroupInfo>');
  if (action === 'DescribeSecurityGroupRules') return ec2(action, '<securityGroupRuleSet><item><securityGroupRuleId>sgr-1</securityGroupRuleId><groupId>sg-1</groupId><isEgress>false</isEgress><ipProtocol>tcp</ipProtocol><fromPort>5432</fromPort><toPort>5432</toPort><cidrIpv4>0.0.0.0/0</cidrIpv4><description>the shop</description></item></securityGroupRuleSet>');
  if (action === 'DescribeNetworkInterfaces') return ec2(action, '<networkInterfaceSet><item><networkInterfaceId>eni-1</networkInterfaceId><availabilityZone>eu-central-1a</availabilityZone><vpcId>vpc-1</vpcId><groupSet><item><groupId>sg-1</groupId></item></groupSet><association><publicIp>198.51.100.9</publicIp></association><attachment><instanceId>i-1</instanceId></attachment></item></networkInterfaceSet>');
  if (action === 'DescribeInstances') return ec2(action, '<reservationSet><item><instancesSet><item><instanceId>i-1</instanceId><ipAddress>198.51.100.9</ipAddress><instanceState><name>running</name></instanceState><metadataOptions><httpTokens>optional</httpTokens><httpEndpoint>enabled</httpEndpoint></metadataOptions><tagSet><item><key>Name</key><value>db-1</value></item></tagSet></item></instancesSet></item></reservationSet>');
  if (action === 'DescribeDBInstances') return xml(action, '<DBInstances><DBInstance><DBInstanceIdentifier>shop</DBInstanceIdentifier><Engine>postgres</Engine><PubliclyAccessible>true</PubliclyAccessible><StorageEncrypted>true</StorageEncrypted><BackupRetentionPeriod>7</BackupRetentionPeriod><DeletionProtection>false</DeletionProtection><Endpoint><Port>5432</Port></Endpoint><VpcSecurityGroups><VpcSecurityGroupMembership><VpcSecurityGroupId>sg-1</VpcSecurityGroupId></VpcSecurityGroupMembership></VpcSecurityGroups></DBInstance></DBInstances>');
  if (action === 'DescribeDBClusters') return xml(action, '<DBClusters></DBClusters>');
  if (action === 'DescribeTrails') return page({ trailList: [{ Name: 'all', TrailARN: `arn:aws:cloudtrail:${AWS_REGION}:${AWS_ACCOUNT_ID}:trail/all`, HomeRegion: AWS_REGION }] });
  if (action === 'GetTrailStatus') return page({ IsLogging: false });
  if (action === 'GetEbsEncryptionByDefault') return ec2(action, '<ebsEncryptionByDefault>false</ebsEncryptionByDefault>');
  if (action === 'GetSnapshotBlockPublicAccessState') return ec2(action, '<state>block-all-sharing</state>');
  if (action === 'GetInstanceMetadataDefaults') return ec2(action, '<accountLevel></accountLevel>');
  if (action === 'GetImageBlockPublicAccessState') return ec2(action, '<imageBlockPublicAccessState>unblocked</imageBlockPublicAccessState>');
  if (service === 'guardduty' && url.pathname === '/detector') return page({ detectorIds: ['d1'] });
  if (service === 'guardduty' && url.pathname.endsWith('/findings')) return page({ findingIds: ['g1'] });
  if (service === 'guardduty' && url.pathname.endsWith('/findings/get')) return page({ findings: [{ id: 'g1', title: 'Coin mining', severity: 8, resource: { instanceDetails: { instanceId: 'i-1' } } }] });
  if (service === 'securityhub') return { status: 400, headers: { 'x-amzn-errortype': 'InvalidAccessException' }, json: { message: `Account ${AWS_ACCOUNT_ID} is not subscribed to AWS Security Hub` } };
  if (service === 'eks') return page(url.pathname === '/clusters' ? { clusters: ['shop'] } : { cluster: { name: 'shop', version: '1.33', resourcesVpcConfig: { endpointPublicAccess: true, publicAccessCidrs: ['0.0.0.0/0'] } } });
  if (url.hostname.includes('s3-control')) return { status: 404, xml: '<Error><Code>NoSuchPublicAccessBlockConfiguration</Code><Message>none</Message></Error>' };
  if (service !== 's3') return undefined;
  if (url.pathname === '/') return { xml: `<ListAllMyBucketsResult><Buckets><Bucket><Name>acme-files</Name><BucketRegion>${AWS_REGION}</BucketRegion></Bucket></Buckets></ListAllMyBucketsResult>` };
  if (method === 'HEAD') return { headers: { 'x-amz-bucket-region': AWS_REGION }, text: '' };
  if (url.searchParams.has('publicAccessBlock')) return { status: 404, xml: '<Error><Code>NoSuchPublicAccessBlockConfiguration</Code><Message>none</Message></Error>' };
  if (url.searchParams.has('policyStatus')) return { status: 404, xml: '<Error><Code>NoSuchBucketPolicy</Code><Message>none</Message></Error>' };
  if (url.searchParams.has('acl')) return { xml: '<AccessControlPolicy><AccessControlList><Grant><Grantee><URI>http://acs.amazonaws.com/groups/global/AllUsers</URI></Grantee><Permission>READ</Permission></Grant></AccessControlList></AccessControlPolicy>' };
  return undefined;
};

export const AZURE_ROOT = `/subscriptions/${AZURE.subscription}`;
const OWNER = `${AZURE_ROOT}/providers/Microsoft.Authorization/roleDefinitions/8e3af657-a8ff-443c-a75c-2fe8c4bcb635`;
export const AZURE_GROUP = `${AZURE_ROOT}/resourceGroups/shop/providers`;
export const AZURE_RULE = `${AZURE_GROUP}/Microsoft.Network/networkSecurityGroups/web/securityRules/ssh`;
export const AZURE_ASSIGNMENT = `${AZURE_ROOT}/providers/Microsoft.Authorization/roleAssignments/a1`;
export const AZURE_STORAGE = `${AZURE_GROUP}/Microsoft.Storage/storageAccounts/acmefiles`;
export const AZURE_DATABASE = `${AZURE_GROUP}/Microsoft.DBforPostgreSQL/flexibleServers/shop`;
export const AZURE_SITE = `${AZURE_GROUP}/Microsoft.Web/sites/shop`;
export const nsgRule = { id: AZURE_RULE, name: 'ssh', properties: { provisioningState: 'Succeeded', direction: 'Inbound', access: 'Allow', priority: 200, protocol: 'Tcp', sourceAddressPrefix: '*', sourcePortRange: '*', destinationAddressPrefix: '*', destinationPortRange: '22' } };
export const roleAssignment = { id: AZURE_ASSIGNMENT, properties: { scope: AZURE_ROOT, roleDefinitionId: OWNER, principalType: 'ServicePrincipal', principalId: 'p-1' } };
const token = (oid: string) => ['e30', Buffer.from(JSON.stringify({ oid })).toString('base64url'), 'x'].join('.');

/** An Azure subscription with one weakness of nearly every kind. */
export const azureAccount: Answers = ({ url }) => {
  const path = decodeURIComponent(url.pathname);
  const list = (...value: object[]) => page({ value });
  if (path.endsWith('/oauth2/v2.0/token')) return page({ access_token: token('own-principal'), expires_in: 3600 });
  if (path === AZURE_ROOT) return page({ displayName: 'Acme production' });
  if (path.endsWith('Microsoft.Security/alerts')) return list({ id: `${AZURE_ROOT}/providers/Microsoft.Security/locations/westeurope/alerts/x`, properties: { severity: 'High', status: 'Active', compromisedEntity: 'web-1', alertDisplayName: 'Brute force' } });
  if (path.endsWith('Microsoft.Security/assessments')) return list({ name: 'k1', properties: { displayName: 'Use MFA', status: { code: 'Unhealthy' }, resourceDetails: { Id: `${AZURE_ROOT}/one` } } });
  if (path.endsWith('Microsoft.Security/assessmentMetadata')) return list({ name: 'k1', properties: { severity: 'High' } });
  if (path.endsWith('Microsoft.Authorization/roleAssignments')) return list(roleAssignment);
  if (path.endsWith('Microsoft.Network/networkSecurityGroups')) return list({ id: AZURE_RULE.replace(/\/securityRules.*/, ''), name: 'web', properties: { securityRules: [nsgRule], subnets: [] } });
  if (path.endsWith('Microsoft.Network/networkInterfaces')) return list({ id: `${AZURE_GROUP}/Microsoft.Network/networkInterfaces/nic`, name: 'nic', location: 'westeurope', properties: { networkSecurityGroup: { id: AZURE_RULE.replace(/\/securityRules.*/, '') }, virtualMachine: { id: `${AZURE_GROUP}/Microsoft.Compute/virtualMachines/web-1` }, ipConfigurations: [{ properties: { publicIPAddress: { id: `${AZURE_GROUP}/Microsoft.Network/publicIPAddresses/ip` } } }] } });
  if (path.endsWith('Microsoft.Network/publicIPAddresses')) return list({ id: `${AZURE_GROUP}/Microsoft.Network/publicIPAddresses/ip`, properties: { ipAddress: '198.51.100.20' } });
  if (path.endsWith('Microsoft.Storage/storageAccounts')) return list({ id: AZURE_STORAGE, name: 'acmefiles', location: 'westeurope', properties: { allowBlobPublicAccess: true, supportsHttpsTrafficOnly: false, minimumTlsVersion: 'TLS1_0' } });
  if (path === `${AZURE_STORAGE}/blobServices/default/containers`) return list({ name: 'images', properties: { publicAccess: 'Blob' } }, { name: 'orders', properties: { publicAccess: 'None' } });
  if (path.endsWith('Microsoft.KeyVault/vaults')) return list({ id: `${AZURE_GROUP}/Microsoft.KeyVault/vaults/keys`, name: 'keys', location: 'westeurope', properties: {} });
  if (path.endsWith('Microsoft.DBforPostgreSQL/flexibleServers')) return list({ id: AZURE_DATABASE, name: 'shop', location: 'westeurope', properties: { version: '16', network: { publicNetworkAccess: 'Enabled' } } });
  if (path === `${AZURE_DATABASE}/firewallRules`) return list({ name: 'all', properties: { startIpAddress: '0.0.0.0', endIpAddress: '255.255.255.255' } });
  if (path === `${AZURE_DATABASE}/configurations/require_secure_transport`) return page({ properties: { value: 'off' } });
  if (path.endsWith('Microsoft.ContainerService/managedClusters')) return list({ id: `${AZURE_GROUP}/Microsoft.ContainerService/managedClusters/shop`, name: 'shop', properties: { enableRBAC: true } });
  if (path.endsWith('Microsoft.Web/sites')) return list({ id: AZURE_SITE, name: 'shop', location: 'westeurope', properties: { httpsOnly: false } });
  if (path.endsWith('Microsoft.Insights/diagnosticSettings')) return list();
  if (path.endsWith('Microsoft.Security/pricings')) return list({ name: 'VirtualMachines', properties: { pricingTier: 'Free' } });
  return undefined;
};
