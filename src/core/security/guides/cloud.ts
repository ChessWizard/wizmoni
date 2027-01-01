import { notedCommand } from '../../cloudsec/repairs';
import type { CloudId } from '../../providers/registry';
import { CLOUD_IDS } from '../../providers/registry';
import type { CLOUD_SCAN_CHECKS } from '../cloud';
import type { GuideBuilder, GuideCare, GuideCode, GuideLink, GuidePlace } from './model';
import { quoted, records, shell } from './model';

type CloudScanCheck = (typeof CLOUD_SCAN_CHECKS)[number];

interface CloudWays {
  /** What usually repairs it, for accounts whose own lines are not known. */
  usual: string;
  verify: string;
  links: GuideLink[];
}

export const CLOUD_SHELLS: Record<CloudId, GuidePlace> = { gcp: 'gcloud', aws: 'awsCli', azure: 'azureCli' };
export const cloudShell = (cloud: CloudId, body: string): GuideCode => shell(body, CLOUD_SHELLS[cloud]);

export const cloudIn = (value: unknown): CloudId => CLOUD_IDS.find((cloud) => cloud === value) ?? 'gcp';

const link = (name: string, url: string): GuideLink => ({ name, url });
export const CLOUD_LINKS = {
  gcpIam: link('Google Cloud: using IAM securely', 'https://docs.cloud.google.com/iam/docs/using-iam-securely'),
  gcpKeys: link('Google Cloud: service account keys', 'https://docs.cloud.google.com/iam/docs/best-practices-for-managing-service-account-keys'),
  gcpBuckets: link('Cloud Storage: public access prevention', 'https://docs.cloud.google.com/storage/docs/public-access-prevention'),
  gcpSql: link('Cloud SQL: authorized networks', 'https://docs.cloud.google.com/sql/docs/postgres/authorize-networks'),
  gcpSqlTls: link('Cloud SQL: SSL/TLS', 'https://docs.cloud.google.com/sql/docs/postgres/configure-ssl-instance'),
  gke: link('Google Kubernetes Engine: hardening', 'https://docs.cloud.google.com/kubernetes-engine/docs/how-to/hardening-your-cluster'),
  gcpAudit: link('Google Cloud: Data Access audit logs', 'https://docs.cloud.google.com/logging/docs/audit/configure-data-access'),
  scc: link('Security Command Center: investigating threats', 'https://docs.cloud.google.com/security-command-center/docs/how-to-investigate-threats'),
  awsIam: link('AWS: security best practices in IAM', 'https://docs.aws.amazon.com/IAM/latest/UserGuide/best-practices.html'),
  awsKeys: link('AWS: access keys of IAM users', 'https://docs.aws.amazon.com/IAM/latest/UserGuide/id_credentials_access-keys.html'),
  s3: link('Amazon S3: blocking public access', 'https://docs.aws.amazon.com/AmazonS3/latest/userguide/access-control-block-public-access.html'),
  rds: link('Amazon RDS: security best practices', 'https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/CHAP_BestPractices.Security.html'),
  metadata: link('Amazon EC2: instance metadata service', 'https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/configuring-instance-metadata-service.html'),
  eks: link('Amazon EKS: cluster endpoint', 'https://docs.aws.amazon.com/eks/latest/userguide/cluster-endpoint.html'),
  trail: link('AWS CloudTrail: security best practices', 'https://docs.aws.amazon.com/awscloudtrail/latest/userguide/best-practices-security.html'),
  guardDuty: link('Amazon GuardDuty: findings', 'https://docs.aws.amazon.com/guardduty/latest/ug/guardduty_findings.html'),
  rbac: link('Azure: best practices for roles', 'https://learn.microsoft.com/en-us/azure/role-based-access-control/best-practices'),
  blob: link('Azure Storage: preventing anonymous access', 'https://learn.microsoft.com/en-us/azure/storage/blobs/anonymous-read-access-prevent'),
  vault: link('Azure Key Vault: security', 'https://learn.microsoft.com/en-us/azure/key-vault/general/secure-key-vault'),
  azurePostgres: link('Azure Database for PostgreSQL: public access', 'https://learn.microsoft.com/en-us/azure/postgresql/network/concepts-networking-public'),
  aks: link('Azure Kubernetes Service: authorized addresses', 'https://learn.microsoft.com/en-us/azure/aks/api-server-authorized-ip-ranges'),
  activity: link('Azure Monitor: activity log', 'https://learn.microsoft.com/en-us/azure/azure-monitor/fundamentals/activity-log'),
  defender: link('Defender for Cloud: responding to alerts', 'https://learn.microsoft.com/en-us/azure/defender-for-cloud/manage-respond-alerts'),
} as const;

const WAYS: Record<CloudScanCheck, { care: GuideCare; clouds: Partial<Record<CloudId, CloudWays>> }> = {
  'security.cloud.roles': {
    care: 'cloudRights',
    clouds: {
      gcp: { usual: 'gcloud projects remove-iam-policy-binding YOUR_PROJECT --member=YOUR_MEMBER --role=YOUR_ROLE', verify: "gcloud projects get-iam-policy YOUR_PROJECT --flatten='bindings[].members' --format='table(bindings.role,bindings.members)'", links: [CLOUD_LINKS.gcpIam] },
      aws: { usual: 'aws iam detach-user-policy --user-name YOUR_USER --policy-arn arn:aws:iam::aws:policy/AdministratorAccess', verify: 'aws iam list-entities-for-policy --policy-arn arn:aws:iam::aws:policy/AdministratorAccess', links: [CLOUD_LINKS.awsIam] },
      azure: { usual: 'az role assignment delete --assignee YOUR_PRINCIPAL --role YOUR_ROLE --scope /subscriptions/YOUR_SUBSCRIPTION', verify: 'az role assignment list --scope /subscriptions/YOUR_SUBSCRIPTION --output table', links: [CLOUD_LINKS.rbac] },
    },
  },
  'security.cloud.keys': {
    care: 'rotate',
    clouds: {
      gcp: { usual: 'gcloud iam service-accounts keys disable YOUR_KEY --iam-account=YOUR_ACCOUNT', verify: 'gcloud iam service-accounts keys list --iam-account=YOUR_ACCOUNT --managed-by=user', links: [CLOUD_LINKS.gcpKeys] },
      aws: { usual: 'aws iam update-access-key --user-name YOUR_USER --access-key-id YOUR_KEY --status Inactive', verify: 'aws iam list-access-keys --user-name YOUR_USER', links: [CLOUD_LINKS.awsKeys] },
    },
  },
  'security.cloud.buckets': {
    care: 'bucket',
    clouds: {
      gcp: { usual: 'gcloud storage buckets update gs://YOUR_BUCKET --public-access-prevention', verify: 'gcloud storage buckets get-iam-policy gs://YOUR_BUCKET', links: [CLOUD_LINKS.gcpBuckets] },
      aws: { usual: 'aws s3api put-public-access-block --bucket YOUR_BUCKET --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true', verify: 'aws s3api get-public-access-block --bucket YOUR_BUCKET', links: [CLOUD_LINKS.s3] },
      azure: { usual: 'az storage account update --name YOUR_ACCOUNT --resource-group YOUR_GROUP --allow-blob-public-access false --https-only true', verify: 'az storage account show --name YOUR_ACCOUNT --resource-group YOUR_GROUP --query allowBlobPublicAccess', links: [CLOUD_LINKS.blob, CLOUD_LINKS.vault] },
    },
  },
  'security.cloud.sql': {
    care: 'cloudRights',
    clouds: {
      gcp: { usual: 'gcloud sql instances patch YOUR_INSTANCE --ssl-mode=ENCRYPTED_ONLY', verify: "gcloud sql instances describe YOUR_INSTANCE --format='yaml(settings.ipConfiguration,settings.backupConfiguration)'", links: [CLOUD_LINKS.gcpSql, CLOUD_LINKS.gcpSqlTls] },
      aws: { usual: 'aws rds modify-db-instance --db-instance-identifier YOUR_INSTANCE --no-publicly-accessible --apply-immediately', verify: "aws rds describe-db-instances --query 'DBInstances[].[DBInstanceIdentifier,PubliclyAccessible,StorageEncrypted,BackupRetentionPeriod]' --output table", links: [CLOUD_LINKS.rds] },
      azure: { usual: 'az resource delete --ids YOUR_SERVER_ID/firewallRules/YOUR_RULE', verify: "az rest --method get --url 'https://management.azure.com/YOUR_SERVER_ID/firewallRules?api-version=2024-08-01'", links: [CLOUD_LINKS.azurePostgres] },
    },
  },
  'security.cloud.compute': {
    care: 'lockout',
    clouds: {
      gcp: { usual: 'gcloud container clusters update YOUR_CLUSTER --location=YOUR_LOCATION --enable-master-authorized-networks --master-authorized-networks=YOUR_ADDRESS/32', verify: "gcloud container clusters describe YOUR_CLUSTER --location=YOUR_LOCATION --format='yaml(masterAuthorizedNetworksConfig,legacyAbac)'", links: [CLOUD_LINKS.gke] },
      aws: { usual: 'aws eks update-cluster-config --name YOUR_CLUSTER --resources-vpc-config endpointPublicAccess=true,endpointPrivateAccess=true,publicAccessCidrs=YOUR_ADDRESS/32', verify: 'aws eks describe-cluster --name YOUR_CLUSTER --query cluster.resourcesVpcConfig', links: [CLOUD_LINKS.eks, CLOUD_LINKS.metadata] },
      azure: { usual: 'az aks update --name YOUR_CLUSTER --resource-group YOUR_GROUP --api-server-authorized-ip-ranges YOUR_ADDRESS/32', verify: 'az aks show --name YOUR_CLUSTER --resource-group YOUR_GROUP --query apiServerAccessProfile', links: [CLOUD_LINKS.aks] },
    },
  },
  'security.cloud.logging': {
    care: 'nothing',
    clouds: {
      gcp: { usual: 'gcloud projects get-iam-policy YOUR_PROJECT --format=yaml > policy.yaml\ngcloud projects set-iam-policy YOUR_PROJECT policy.yaml', verify: "gcloud projects get-iam-policy YOUR_PROJECT --format='yaml(auditConfigs)'", links: [CLOUD_LINKS.gcpAudit] },
      aws: { usual: 'aws cloudtrail create-trail --name YOUR_TRAIL --s3-bucket-name YOUR_BUCKET --is-multi-region-trail\naws cloudtrail start-logging --name YOUR_TRAIL\naws guardduty create-detector --enable', verify: 'aws cloudtrail get-trail-status --name YOUR_TRAIL', links: [CLOUD_LINKS.trail] },
      azure: { usual: `az monitor diagnostic-settings subscription create --name YOUR_SETTING --location YOUR_REGION --workspace YOUR_WORKSPACE_ID --logs '[{"category":"Administrative","enabled":true},{"category":"Security","enabled":true},{"category":"Policy","enabled":true}]'`, verify: 'az monitor diagnostic-settings subscription list', links: [CLOUD_LINKS.activity] },
    },
  },
  'security.cloud.provider': {
    care: 'nothing',
    clouds: {
      gcp: { usual: '', verify: `gcloud scc findings list projects/YOUR_PROJECT --filter='state="ACTIVE" AND NOT mute="MUTED"'`, links: [CLOUD_LINKS.scc] },
      aws: { usual: '', verify: "aws securityhub get-findings --max-items 20 --filters '{\"WorkflowStatus\":[{\"Value\":\"NEW\",\"Comparison\":\"EQUALS\"}]}'", links: [CLOUD_LINKS.guardDuty] },
      azure: { usual: '', verify: 'az security alert list --output table\naz security assessment list --output table', links: [CLOUD_LINKS.defender] },
    },
  },
};

const COMMANDS_MOST = 12;

/** The commands that repair what was found, one block per cloud, written with the names the check noted down. */
function cloudGuide(check: CloudScanCheck): GuideBuilder {
  const { care, clouds } = WAYS[check];
  return (_subject, { evidence }) => {
    const found = records(evidence.found).map((item) => ({ cloud: cloudIn(item.cloud), command: notedCommand(cloudIn(item.cloud), item.repair) }));
    const seen = CLOUD_IDS.filter((cloud) => clouds[cloud] && found.some((item) => item.cloud === cloud));
    const shown = seen.length ? seen : CLOUD_IDS.filter((cloud) => clouds[cloud]);
    const commands = (cloud: CloudId) => [...new Set(found.flatMap((item) => (item.cloud === cloud && item.command ? [item.command] : [])))].slice(0, COMMANDS_MOST).join('\n');
    return {
      change: shown.map((cloud) => cloudShell(cloud, commands(cloud) || (clouds[cloud]?.usual ?? ''))),
      verify: shown.map((cloud) => cloudShell(cloud, clouds[cloud]?.verify ?? '')),
      care,
      links: shown.flatMap((cloud) => clouds[cloud]?.links ?? []),
    };
  };
}

export const cloudGuides: Record<string, GuideBuilder> = Object.fromEntries(Object.keys(WAYS).map((check) => [check, cloudGuide(check as CloudScanCheck)]));

export interface OpenRule {
  cloud: CloudId;
  account: string;
  name: string;
  rule: string;
  reference: string;
  remote: number[];
}

const unique = (lines: readonly string[]): string => [...new Set(lines)].join('\n');

/** Closing a rule that lets the internet in, and the way to reach a machine without an open port, as each cloud does it. */
export const DOOR_WAYS: Record<Exclude<CloudId, 'gcp'>, { close: (rules: readonly OpenRule[]) => string; reach: string; verify: (rules: readonly OpenRule[]) => string; links: GuideLink[]; tunnel: GuideLink }> = {
  aws: {
    close: (rules) =>
      unique(
        rules.flatMap(({ account, reference }) => {
          const [group = '', ...ids] = reference.split(',');
          const region = quoted(account.split(' · ')[1] ?? 'YOUR_REGION');
          return [`aws ec2 authorize-security-group-ingress --region ${region} --group-id ${quoted(group)} --protocol tcp --port YOUR_PORT --cidr YOUR_ADDRESS/32`, `aws ec2 revoke-security-group-ingress --region ${region} --group-id ${quoted(group)} --security-group-rule-ids ${ids.map(quoted).join(' ')}`];
        }),
      ),
    reach: 'aws ssm start-session --target YOUR_INSTANCE',
    verify: (rules) => unique(rules.map(({ account, reference }) => `aws ec2 describe-security-group-rules --region ${quoted(account.split(' · ')[1] ?? 'YOUR_REGION')} --filters ${quoted(`Name=group-id,Values=${reference.split(',')[0]}`)}`)),
    links: [link('Amazon VPC: security group rules', 'https://docs.aws.amazon.com/vpc/latest/userguide/security-group-rules.html')],
    tunnel: link('AWS: Session Manager', 'https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager.html'),
  },
  azure: {
    close: (rules) => unique(rules.map(({ reference }) => `az network nsg rule update --ids ${quoted(reference)} --source-address-prefixes YOUR_ADDRESS/32`)),
    reach: 'az network bastion ssh --name YOUR_BASTION --resource-group YOUR_GROUP --target-resource-id YOUR_MACHINE_ID --auth-type ssh-key --username YOUR_USER --ssh-key YOUR_KEY_FILE',
    verify: (rules) => unique(rules.map(({ reference }) => `az network nsg rule show --ids ${quoted(reference)} --query properties.sourceAddressPrefix`)),
    links: [link('Azure: network security groups', 'https://learn.microsoft.com/en-us/azure/virtual-network/network-security-groups-overview')],
    tunnel: link('Azure Bastion', 'https://learn.microsoft.com/en-us/azure/bastion/bastion-overview'),
  },
};
