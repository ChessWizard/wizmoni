import type { CloudChange } from '../cloud/activity';
import type { CloudId } from '../providers/registry';

export const EVENT_KINDS = ['access', 'keys', 'network', 'data', 'logging', 'signIn'] as const;
export type SecurityEventKind = (typeof EVENT_KINDS)[number];

export interface SecurityEvent extends CloudChange {
  kind: SecurityEventKind;
}

type Pattern = readonly [SecurityEventKind, RegExp];

/** What the audit trails call the changes that move a border: who may do what, which keys exist, what the internet reaches, and what is still recorded. */
const PATTERNS: Record<CloudId, readonly Pattern[]> = {
  gcp: [
    ['access', /(?:^|\.)SetI(?:am|AM)Policy$|setIamPermissions$|\.(?:Create|Update|Delete|Undelete)Role$|\.(?:Create|Delete|Disable|Enable|Undelete)ServiceAccount$/],
    ['keys', /ServiceAccountKey$|\.ApiKeys\.(?:Create|Update|Delete|Undelete)Key$/],
    ['network', /compute\.(?:firewalls|firewallPolicies|networkFirewallPolicies|securityPolicies)\.(?:insert|patch|update|delete|addRule|patchRule|removeRule)$/],
    ['data', /cloudsql\.(?:instances\.(?:update|patch|delete|export)|users\.(?:create|update|delete))$|storage\.buckets\.(?:update|delete)$|\.CryptoKeyVersion$|DestroyCryptoKeyVersion$/],
    ['logging', /\.ConfigServiceV2\.(?:Update|Delete)(?:Sink|Bucket|Exclusion|Settings)$|ServiceUsage\.DisableService$|\.SecurityCenter\./],
  ],
  aws: [
    ['signIn', /^signin:(?:ConsoleLogin|SwitchRole)$/],
    ['keys', /^iam:(?:Create|Update|Delete)(?:AccessKey|LoginProfile|ServiceSpecificCredential)$|^iam:(?:DeactivateMFADevice|DeleteVirtualMFADevice)$/],
    ['access', /^iam:(?:Create|Delete)(?:User|Role|Policy|PolicyVersion|Group|SAMLProvider|OpenIDConnectProvider)$|^iam:(?:Attach|Detach|Put|Delete)(?:User|Role|Group)Policy$|^iam:(?:AddUserToGroup|UpdateAssumeRolePolicy|PassRole)$/],
    ['network', /^ec2:(?:Authorize|Revoke|Modify|Create|Delete)SecurityGroup|^ec2:(?:Create|Replace|Delete)NetworkAclEntry$|^wafv2:(?:Update|Delete)/],
    ['data', /^s3:(?:Put|Delete)Bucket(?:Policy|Acl|PublicAccessBlock|Encryption)$|^s3:(?:Put|Delete)(?:Account)?PublicAccessBlock$|^s3:DeleteBucket$|^rds:(?:Modify|Delete|Restore)DB|^ec2:Modify(?:Snapshot|Image)Attribute$|^kms:(?:ScheduleKeyDeletion|DisableKey|PutKeyPolicy)$/],
    ['logging', /^cloudtrail:(?:StopLogging|DeleteTrail|UpdateTrail|PutEventSelectors)$|^guardduty:(?:DeleteDetector|UpdateDetector|ArchiveFindings)$|^logs:DeleteLogGroup$|^config:(?:StopConfigurationRecorder|DeleteConfigurationRecorder)$|^securityhub:DisableSecurityHub$/],
  ],
  azure: [
    ['access', /^microsoft\.authorization\/(?:roleassignments|roledefinitions|elevateaccess|policyassignments)\b.*(?:write|delete|action)$/],
    ['keys', /\/(?:listkeys|regeneratekey|listaccountsas|listservicesas)\/action$|^microsoft\.keyvault\/vaults\/(?:accesspolicies\/)?(?:write|delete)$/],
    ['network', /^microsoft\.network\/(?:networksecuritygroups|firewallpolicies|frontdoorwebapplicationfirewallpolicies|applicationgatewaywebapplicationfirewallpolicies)\b.*(?:write|delete)$/],
    ['data', /^microsoft\.storage\/storageaccounts\/(?:write|delete)$|^microsoft\.dbforpostgresql\/flexibleservers\/(?:write|delete|firewallrules\/(?:write|delete))$/],
    ['logging', /^microsoft\.insights\/diagnosticsettings\/(?:write|delete)$|^microsoft\.security\/(?:pricings|securitycontacts|alertssuppressionrules)\/(?:write|delete)$/],
  ],
};

export function securityEventKind(cloud: CloudId, what: string): SecurityEventKind | null {
  const name = cloud === 'azure' ? what.toLowerCase() : what;
  return PATTERNS[cloud].find(([, pattern]) => pattern.test(name))?.[0] ?? null;
}

export function securityEvents(cloud: CloudId, changes: readonly CloudChange[]): SecurityEvent[] {
  return changes.flatMap((change) => {
    const kind = securityEventKind(cloud, change.what);
    return kind ? [{ ...change, kind }] : [];
  });
}

/** The same changes as a filter of Cloud Logging, so that a busy project is not read in full. */
export const GCP_EVENT_FILTER = '(SetI(am|AM)Policy|setIamPermissions|ServiceAccount(Key)?|(Create|Update|Delete|Undelete)Role|ApiKeys\\\\..*Key|compute\\\\.(firewalls|firewallPolicies|networkFirewallPolicies|securityPolicies)\\\\..*|cloudsql\\\\.(instances|users)\\\\..*|storage\\\\.buckets\\\\.(update|delete)|CryptoKeyVersion|ConfigServiceV2\\\\.(Update|Delete).*|DisableService|SecurityCenter\\\\..*)$';
export const AZURE_EVENT_PROVIDERS = ['Microsoft.Authorization', 'Microsoft.Network', 'Microsoft.Storage', 'Microsoft.KeyVault', 'Microsoft.DBforPostgreSQL', 'microsoft.insights', 'Microsoft.Security'] as const;
export const AWS_EVENT_SOURCES = ['ec2.amazonaws.com', 's3.amazonaws.com', 'rds.amazonaws.com', 'cloudtrail.amazonaws.com'] as const;
