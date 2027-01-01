import { awsPartition } from '../../aws/places';
import type { AwsHost, AzureHost } from '../../hosts/target';
import { isAwsHost, isAzureHost } from '../../hosts/target';
import type { Guide, GuideBuilder, GuideCode, GuideDraft, GuideLink, GuideSubject } from './model';
import { code, named, options, quoted, records, shell, slug, textOf, words } from './model';

const link = (name: string, url: string): GuideLink => ({ name, url });

const DOCS = {
  task: link('Amazon ECS: task definition parameters', 'https://docs.aws.amazon.com/AmazonECS/latest/developerguide/task_definition_parameters.html'),
  taskSecrets: link('Amazon ECS: secrets from Secrets Manager', 'https://docs.aws.amazon.com/AmazonECS/latest/developerguide/secrets-envvar-secrets-manager.html'),
  lambdaSecrets: link('AWS Lambda: secrets from Secrets Manager', 'https://docs.aws.amazon.com/lambda/latest/dg/with-secrets-manager.html'),
  lambdaUrl: link('AWS Lambda: access to function URLs', 'https://docs.aws.amazon.com/lambda/latest/dg/urls-auth.html'),
  awsRoles: link('AWS: best practices for IAM', 'https://docs.aws.amazon.com/IAM/latest/UserGuide/best-practices.html'),
  metadata: link('Amazon EC2: instance metadata service', 'https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/configuring-instance-metadata-service.html'),
  groups: link('Amazon VPC: security group rules', 'https://docs.aws.amazon.com/vpc/latest/userguide/security-group-rules.html'),
  certificates: link('AWS Certificate Manager: renewal', 'https://docs.aws.amazon.com/acm/latest/userguide/managed-renewal.html'),
  balancerTls: link('Elastic Load Balancing: security policies', 'https://docs.aws.amazon.com/elasticloadbalancing/latest/application/describe-ssl-policies.html'),
  gatewayTls: link('Azure Application Gateway: TLS policies', 'https://learn.microsoft.com/en-us/azure/application-gateway/application-gateway-ssl-policy-overview'),
  siteTls: link('Azure App Service: TLS', 'https://learn.microsoft.com/en-us/azure/app-service/overview-tls'),
  parameters: link('Amazon RDS: parameter groups', 'https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_WorkingWithDBInstanceParamGroups.html'),
  rdsNetwork: link('Amazon RDS: databases in a VPC', 'https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_VPC.WorkingWithRDSInstanceinaVPC.html'),
  rdsCertificates: link('Amazon RDS: certificate rotation', 'https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/UsingWithRDS.SSL-certificate-rotation.html'),
  rdsUpgrade: link('Amazon RDS: PostgreSQL upgrades', 'https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_UpgradeDBInstance.PostgreSQL.html'),
  cacheAuth: link('Amazon ElastiCache: AUTH', 'https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/auth.html'),
  cacheTls: link('Amazon ElastiCache: in-transit encryption', 'https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/in-transit-encryption.html'),
  cacheUpgrade: link('Amazon ElastiCache: engine versions', 'https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/VersionManagement.HowTo.html'),
  appSecrets: link('Azure Container Apps: secrets', 'https://learn.microsoft.com/en-us/azure/container-apps/manage-secrets'),
  appCertificates: link('Azure Container Apps: managed certificates', 'https://learn.microsoft.com/en-us/azure/container-apps/custom-domains-managed-certificates'),
  appIngress: link('Azure Container Apps: ingress', 'https://learn.microsoft.com/en-us/azure/container-apps/ingress-overview'),
  siteSecrets: link('Azure App Service: Key Vault references', 'https://learn.microsoft.com/en-us/azure/app-service/app-service-key-vault-references'),
  siteCertificates: link('Azure App Service: certificates', 'https://learn.microsoft.com/en-us/azure/app-service/configure-ssl-certificate'),
  siteAccess: link('Azure App Service: access restrictions', 'https://learn.microsoft.com/en-us/azure/app-service/app-service-ip-restrictions'),
  azureRoles: link('Azure: best practices for roles', 'https://learn.microsoft.com/en-us/azure/role-based-access-control/best-practices'),
  trustedLaunch: link('Azure: Trusted Launch', 'https://learn.microsoft.com/en-us/azure/virtual-machines/trusted-launch'),
  nsg: link('Azure: network security groups', 'https://learn.microsoft.com/en-us/azure/virtual-network/network-security-groups-overview'),
  azureParameters: link('Azure Database for PostgreSQL: server parameters', 'https://learn.microsoft.com/en-us/azure/postgresql/parameters/concepts-parameters'),
  azurePostgresNetwork: link('Azure Database for PostgreSQL: public access', 'https://learn.microsoft.com/en-us/azure/postgresql/network/concepts-networking-public'),
  azurePostgresUpgrade: link('Azure Database for PostgreSQL: major versions', 'https://learn.microsoft.com/en-us/azure/postgresql/configure-maintain/concepts-major-version-upgrade'),
  azureMaintenance: link('Azure Database for PostgreSQL: maintenance', 'https://learn.microsoft.com/en-us/azure/postgresql/configure-maintain/concepts-maintenance'),
  azureRedisVersion: link('Azure Cache for Redis: versions', 'https://learn.microsoft.com/en-us/azure/azure-cache-for-redis/cache-how-to-upgrade'),
  azureRedisTls: link('Azure Cache for Redis: TLS', 'https://learn.microsoft.com/en-us/azure/azure-cache-for-redis/cache-remove-tls-10-11'),
  googleCertificates: link('Google Cloud: SSL certificates', 'https://docs.cloud.google.com/load-balancing/docs/ssl-certificates/troubleshooting'),
  googleTls: link('Google Cloud: SSL policies', 'https://docs.cloud.google.com/load-balancing/docs/ssl-policies-concepts'),
  sqlFlags: link('Cloud SQL: database flags', 'https://docs.cloud.google.com/sql/docs/postgres/flags'),
  sqlTls: link('Cloud SQL: SSL/TLS', 'https://docs.cloud.google.com/sql/docs/postgres/configure-ssl-instance'),
  sqlPrivate: link('Cloud SQL: private IP', 'https://docs.cloud.google.com/sql/docs/postgres/configure-private-ip'),
  sqlUpgrade: link('Cloud SQL: major versions', 'https://docs.cloud.google.com/sql/docs/postgres/upgrade-major-db-version-inplace'),
  sqlMaintenance: link('Cloud SQL: self-service maintenance', 'https://docs.cloud.google.com/sql/docs/postgres/self-service-maintenance'),
  memorystoreNetwork: link('Memorystore: networking', 'https://docs.cloud.google.com/memorystore/docs/redis/networking'),
  memorystoreAuth: link('Memorystore: AUTH', 'https://docs.cloud.google.com/memorystore/docs/redis/manage-redis-auth'),
  memorystoreTls: link('Memorystore: in-transit encryption', 'https://docs.cloud.google.com/memorystore/docs/redis/about-in-transit-encryption'),
} as const;

const aws = (body: string): GuideCode => shell(body, 'awsCli');
const azure = (body: string): GuideCode => shell(body, 'azureCli');
const gcloud = (body: string): GuideCode => shell(body, 'gcloud');

const regionOf = (host: { region: string }): string => ` --region ${quoted(host.region || 'YOUR_REGION')}`;
const groupOf = (host: AzureHost): string => ` --resource-group ${quoted(host.group || 'YOUR_GROUP')} --subscription ${quoted(host.subscription || 'YOUR_SUBSCRIPTION')}`;
const siteName = (host: AzureHost): string => {
  const [name, slot] = host.name.split('/');
  return `${quoted(name || 'YOUR_APP')}${groupOf(host)}${slot ? ` --slot ${quoted(slot)}` : ''}`;
};

type EcsHost = Extract<AwsHost, { type: 'aws_ecs' | 'aws_ecs_task' }>;
const REGISTERED_ONLY = '.taskDefinitionArn, .revision, .status, .requiresAttributes, .compatibilities, .registeredAt, .registeredBy';

function ecsPlace(host: EcsHost): { flags: string; name: string } {
  return { flags: `${regionOf(host)} --cluster ${quoted(host.cluster || 'default')}`, name: quoted(host.name || 'YOUR_SERVICE') };
}

function readTask(host: EcsHost): string {
  const { flags, name } = ecsPlace(host);
  const task = host.type === 'aws_ecs' ? `"$(aws ecs describe-services${flags} --services ${name} --query 'services[0].taskDefinition' --output text)"` : name;
  return `aws ecs describe-task-definition${regionOf(host)} --task-definition ${task} --query taskDefinition > task.json`;
}

const changeTask = (filter: string): string => `jq 'del(${REGISTERED_ONLY}) | ${filter}' task.json > new-task.json`;

/** A task definition never changes: a new revision is registered from the current one, and the service is moved to it. */
function newRevision(host: EcsHost, filter: string, before: readonly GuideCode[] = []): Pick<Guide, 'change' | 'apply' | 'verify'> {
  const { flags, name } = ecsPlace(host);
  const move = host.type === 'aws_ecs' ? `\naws ecs update-service${flags} --service ${name} --task-definition "$(jq -r .family new-task.json)"\naws ecs wait services-stable${flags} --services ${name}` : '';
  return {
    change: before.length ? [aws(readTask(host)), ...before, aws(changeTask(filter))] : [aws(`${readTask(host)}\n${changeTask(filter)}`)],
    apply: [aws(`aws ecs register-task-definition${regionOf(host)} --cli-input-json file://new-task.json${move}`)],
    verify: [aws(`aws ecs describe-task-definition${regionOf(host)} --task-definition "$(jq -r .family new-task.json)" --query 'taskDefinition.containerDefinitions'`)],
  };
}

const ECS_FILTERS: Record<string, { filter: string; care: GuideDraft['care'] }> = {
  'security.container.privileged': { filter: '.containerDefinitions[] |= (.privileged = false | .linuxParameters.capabilities = {"drop": ["ALL"], "add": ["YOUR_CAPABILITY"]})', care: 'rights' },
  'security.container.root': { filter: '.containerDefinitions[].user = "10001:10001"', care: 'files' },
  'security.container.limits': { filter: '.containerDefinitions[].memory = YOUR_LIMIT_IN_MIB', care: 'memory' },
  'security.container.writable': { filter: '.containerDefinitions[] |= (.readonlyRootFilesystem = true | .mountPoints += [{"sourceVolume": "tmp", "containerPath": "/tmp"}]) | .volumes += [{"name": "tmp"}]', care: 'files' },
  'security.container.privilege_gain': { filter: '.containerDefinitions[].dockerSecurityOptions += ["no-new-privileges"]', care: 'container' },
  'security.container.namespaces': { filter: '.networkMode = "bridge" | del(.pidMode, .ipcMode)', care: 'address' },
};

const asList = (names: readonly string[]): string => names.map((name) => JSON.stringify(name)).join(', ');
const mayRead = (secret: string): string => JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: 'secretsmanager:GetSecretValue', Resource: secret }] });

const SECRET_IN_TS = `import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';

const { SecretString } = await new SecretsManagerClient().send(new GetSecretValueCommand({ SecretId: process.env.SECRET_NAME }));
const secrets = JSON.parse(SecretString ?? '{}');`;

const SECRET_IN_PYTHON = `import json
import os

import boto3

answer = boto3.client('secretsmanager').get_secret_value(SecretId=os.environ['SECRET_NAME'])
secrets = json.loads(answer['SecretString'])`;

function awsSecret(host: AwsHost, name: string, taken: string): GuideCode {
  return aws(`${taken} > secrets.json\naws secretsmanager create-secret${regionOf(host)} --name ${name} --secret-string file://secrets.json --query ARN --output text\nrm secrets.json`);
}

function plainSecrets(subject: GuideSubject, names: readonly string[]): GuideDraft | null {
  const { host } = subject;
  const secret = `${slug(subject.name)}-secrets`;
  const chosen = names.length ? names : ['YOUR_SECRET'];
  const inKebab = (name: string) => slug(name);
  switch (host.type) {
    case 'aws_ecs':
    case 'aws_ecs_task': {
      const secretOnes = `.name | IN(${asList(chosen)})`;
      const filter = `.containerDefinitions[] |= ((.environment // []) as $old | .environment = [$old[] | select(${secretOnes} | not)] | .secrets += [$old[] | select(${secretOnes}) | {name, valueFrom: "YOUR_SECRET_ARN:\\(.name)::"}])`;
      const next = newRevision(host, filter, [
        awsSecret(host, secret, `jq '[.containerDefinitions[].environment[]? | select(${secretOnes}) | {(.name): .value}] | add' task.json`),
        aws(`aws iam put-role-policy --role-name YOUR_EXECUTION_ROLE --policy-name read-${secret} --policy-document '${mayRead('YOUR_SECRET_ARN')}'`),
      ]);
      return { ...next, care: 'secrets', links: [DOCS.taskSecrets] };
    }
    case 'aws_lambda': {
      const at = `${regionOf(host)} --function-name ${quoted(host.name || 'YOUR_FUNCTION')}`;
      return {
        change: [
          aws(`aws lambda get-function-configuration${at} --query Environment > environment.json`),
          awsSecret(host, secret, `jq '.Variables | with_entries(select(.key | IN(${asList(chosen)})))' environment.json`),
          aws(`aws iam put-role-policy --role-name YOUR_FUNCTION_ROLE --policy-name read-${secret} --policy-document '${mayRead('YOUR_SECRET_ARN')}'\njq 'del(.Variables[${asList(chosen)}]) | .Variables.SECRET_NAME = "${secret}"' environment.json > new-environment.json`),
          ...options([code('code', 'ts', SECRET_IN_TS), code('code', 'python', SECRET_IN_PYTHON)], 'code'),
        ],
        apply: [aws(`aws lambda update-function-configuration${at} --environment file://new-environment.json`)],
        verify: [aws(`aws lambda get-function-configuration${at} --query 'keys(Environment.Variables)'`)],
        care: 'secrets',
        links: [DOCS.lambdaSecrets],
      };
    }
    case 'azure_container_app':
    case 'azure_container_job': {
      const cli = `az containerapp${host.type === 'azure_container_job' ? ' job' : ''}`;
      const at = ` --name ${quoted(host.name || 'YOUR_APP')}${groupOf(host)}`;
      return {
        change: [azure(`${cli} secret set${at} --secrets ${chosen.map((name) => `${inKebab(name)}=YOUR_VALUE`).join(' ')}`)],
        apply: [azure(`${cli} update${at} --set-env-vars ${chosen.map((name) => `${name}=secretref:${inKebab(name)}`).join(' ')}`)],
        verify: [azure(`${cli} show${at} --query 'properties.template.containers[].env'`)],
        care: 'secrets',
        links: [DOCS.appSecrets],
      };
    }
    case 'azure_app_service':
      return {
        change: [azure(chosen.map((name) => `az keyvault secret set --vault-name YOUR_VAULT --name ${inKebab(name)} --value YOUR_VALUE`).join('\n'))],
        apply: [azure(`az webapp config appsettings set --name ${siteName(host)} --settings ${chosen.map((name) => `'${name}=@Microsoft.KeyVault(VaultName=YOUR_VAULT;SecretName=${inKebab(name)})'`).join(' ')}`)],
        verify: [azure(`az webapp config appsettings list --name ${siteName(host)} --query '[].name'`)],
        care: 'secrets',
        links: [DOCS.siteSecrets],
      };
    default:
      return null;
  }
}

/** The command that says which digest a tag stands for now, at the registry that keeps the image. */
function digestOf(image: string): GuideCode {
  const ecr = /^\d{12}\.dkr\.ecr\.([a-z0-9-]+)\.amazonaws\.com(?:\.cn)?\/([^:@]+)(?::([^@]+))?$/.exec(image);
  if (ecr) return aws(`aws ecr describe-images --region ${ecr[1]} --repository-name ${quoted(ecr[2])} --image-ids imageTag=${quoted(ecr[3] ?? 'latest')} --query 'imageDetails[0].imageDigest' --output text`);
  const acr = /^([a-z0-9]+)\.azurecr\.[a-z]+\/(.+)$/.exec(image);
  if (acr) return azure(`az acr repository show --name ${acr[1]} --image ${quoted(/:[^/]+$/.test(acr[2]) ? acr[2] : `${acr[2]}:latest`)} --query digest --output tsv`);
  if (/^[a-z0-9-]+-docker\.pkg\.dev\//.test(image)) return gcloud(`gcloud artifacts docker images describe ${quoted(image)} --format='value(image_summary.digest)'`);
  return shell(`docker pull ${quoted(image)}\ndocker image inspect --format '{{index .RepoDigests 0}}' ${quoted(image)}`, 'value');
}

function pinnedImage(subject: GuideSubject, image: string): GuideDraft | null {
  const { host } = subject;
  const pinned = `${image.replace(/:[^:/@]+$/, '')}@sha256:YOUR_DIGEST`;
  const change = [digestOf(image)];
  switch (host.type) {
    case 'aws_ecs':
    case 'aws_ecs_task': {
      const next = newRevision(host, `(.containerDefinitions[] | select(.image == "${image}")).image = "${pinned}"`);
      return { ...next, change: [...change, ...next.change], care: 'container', links: [DOCS.task] };
    }
    case 'azure_container_app':
    case 'azure_container_job': {
      const cli = `az containerapp${host.type === 'azure_container_job' ? ' job' : ''}`;
      const at = ` --name ${quoted(host.name || 'YOUR_APP')}${groupOf(host)}`;
      return { change, apply: [azure(`${cli} update${at} --image ${quoted(pinned)}`)], verify: [azure(`${cli} show${at} --query 'properties.template.containers[].image'`)], care: 'container' };
    }
    case 'azure_app_service':
      return { change, apply: [azure(`az webapp config container set --name ${siteName(host)} --container-image-name ${quoted(pinned)}`)], verify: [azure(`az webapp config container show --name ${siteName(host)}`)], care: 'container' };
    case 'cloud_run_service':
    case 'cloud_run_worker_pool':
    case 'cloud_run_job': {
      const group = host.type === 'cloud_run_service' ? 'services' : host.type === 'cloud_run_job' ? 'jobs' : 'worker-pools';
      const at = `${quoted(host.name || 'YOUR_SERVICE')} --project=${quoted(host.project || 'YOUR_PROJECT')} --region=${quoted(host.region || 'YOUR_REGION')}`;
      return { change, apply: [gcloud(`gcloud run ${group} update ${at} --image=${quoted(pinned)}`)], verify: [gcloud(`gcloud run ${group} describe ${at} --format=yaml`)], care: 'cloudRun' };
    }
    case 'aws_lambda': {
      const at = `${regionOf(host)} --function-name ${quoted(host.name || 'YOUR_FUNCTION')}`;
      return { change, apply: [aws(`aws lambda update-function-code${at} --image-uri ${quoted(pinned)}`)], verify: [aws(`aws lambda get-function${at} --query Code.ResolvedImageUri`)], care: 'container' };
    }
    default:
      return null;
  }
}

function narrowRole(subject: GuideSubject, evidence: Record<string, unknown>): GuideDraft | null {
  const { host } = subject;
  const roles = words(evidence.roles);
  if (isAwsHost(host)) {
    const role = quoted(textOf(evidence.account) || 'YOUR_ROLE');
    const wide = (roles.length ? roles : ['AdministratorAccess']).filter((name) => /^\w+$/.test(name));
    return {
      change: [aws(`aws iam attach-role-policy --role-name ${role} --policy-arn YOUR_POLICY`)],
      apply: [aws(wide.map((name) => `aws iam detach-role-policy --role-name ${role} --policy-arn arn:${awsPartition(host.region)}:iam::aws:policy/${name}`).join('\n'))],
      verify: [aws(`aws iam list-attached-role-policies --role-name ${role}`)],
      care: 'cloudRights',
      links: [DOCS.awsRoles],
    };
  }
  if (!isAzureHost(host)) return null;
  const who = quoted(textOf(evidence.principal) || 'YOUR_IDENTITY');
  const subscription = quoted(`/subscriptions/${host.subscription || 'YOUR_SUBSCRIPTION'}`);
  return {
    change: [azure(`az role assignment create --assignee ${who} --role YOUR_ROLE --scope YOUR_RESOURCE_ID`)],
    apply: [azure((roles.length ? roles : ['Contributor']).map((role) => `az role assignment delete --assignee ${who} --role ${quoted(role)} --scope ${subscription}`).join('\n'))],
    verify: [azure(`az role assignment list --assignee ${who} --all --output table`)],
    care: 'cloudRights',
    links: [DOCS.azureRoles],
  };
}

function closedToOthers({ host }: GuideSubject): GuideDraft | null {
  switch (host.type) {
    case 'aws_lambda': {
      const at = `${regionOf(host)} --function-name ${quoted(host.name || 'YOUR_FUNCTION')}`;
      return { change: [aws(`aws lambda update-function-url-config${at} --auth-type AWS_IAM`)], verify: [aws(`aws lambda get-function-url-config${at}`)], care: 'cloudRun', links: [DOCS.lambdaUrl] };
    }
    case 'azure_container_app': {
      const at = ` --name ${quoted(host.name || 'YOUR_APP')}${groupOf(host)}`;
      return { change: [azure(`az containerapp ingress update${at} --type internal`)], verify: [azure(`az containerapp ingress show${at}`)], care: 'cloudRun', links: [DOCS.appIngress] };
    }
    case 'azure_app_service':
      return { change: [azure(`az webapp config access-restriction add --name ${siteName(host)} --rule-name callers --action Allow --ip-address YOUR_ADDRESS/32 --priority 100`)], verify: [azure(`az webapp config access-restriction show --name ${siteName(host)}`)], care: 'cloudRun', links: [DOCS.siteAccess] };
    default:
      return null;
  }
}

const STORES = new Set(['postgres', 'redis', 'clickhouse', 'nats']);
const KEYS_ONLY = "echo 'PasswordAuthentication no' | sudo tee /etc/ssh/sshd_config.d/00-keys-only.conf\nsudo sshd -t && sudo systemctl reload ssh";

function saferMachine(subject: GuideSubject, evidence: Record<string, unknown>): GuideDraft | null {
  const { host } = subject;
  const reachable = words(evidence.outside).length > 0 && subject.kind !== null && STORES.has(subject.kind);
  if (host.type === 'aws_ec2') {
    const id = quoted(textOf(evidence.id) || host.name || 'YOUR_INSTANCE');
    const at = regionOf(host);
    const card = `"$(aws ec2 describe-instances${at} --instance-ids ${id} --query 'Reservations[0].Instances[0].NetworkInterfaces[0].NetworkInterfaceId' --output text)"`;
    return {
      change: [
        ...(evidence.oldMetadata === false ? [] : [aws(`aws ec2 modify-instance-metadata-options${at} --instance-id ${id} --http-tokens required --http-endpoint enabled`)]),
        ...(reachable ? [aws(`aws ec2 modify-network-interface-attribute${at} --network-interface-id ${card} --no-associate-public-ip-address`)] : []),
      ],
      verify: [aws(`aws ec2 describe-instances${at} --instance-ids ${id} --query 'Reservations[0].Instances[0].[MetadataOptions,PublicIpAddress]'`)],
      care: 'machine',
      links: [DOCS.metadata],
    };
  }
  if (host.type !== 'azure_vm') return null;
  const at = ` --name ${quoted(host.name || 'YOUR_MACHINE')}${groupOf(host)}`;
  return {
    change: [
      ...(evidence.passwords === true ? [shell(KEYS_ONLY, 'server')] : []),
      ...(evidence.secureBoot === true ? [] : [azure(`az vm deallocate${at}\naz vm update${at} --security-type TrustedLaunch --enable-secure-boot true --enable-vtpm true\naz vm start${at}`)]),
      ...(reachable ? [azure(`az vm nic list --vm-name ${quoted(host.name || 'YOUR_MACHINE')}${groupOf(host)}\naz network nic ip-config update --nic-name YOUR_NETWORK_CARD --name YOUR_IP_CONFIG${groupOf(host)} --remove publicIPAddress`)] : []),
    ],
    verify: [azure(`az vm show${at} --show-details --query '{securityProfile: securityProfile, publicIps: publicIps}'`)],
    care: 'machine',
    links: [DOCS.trustedLaunch],
  };
}

function hiddenPorts(host: EcsHost, evidence: Record<string, unknown>): GuideDraft {
  const ports = [...new Set(records(evidence.ports).map((item) => textOf(item.port)).filter((port) => /^\d+$/.test(port)))].slice(0, 8);
  return { change: [aws(closeGroup(host, ports.length ? ports : ['YOUR_PORT']))], verify: [aws(showGroup(host))], care: 'address', links: [DOCS.groups] };
}

const closeGroup = (host: AwsHost, ports: readonly string[]): string => ports.map((port) => `aws ec2 revoke-security-group-ingress${regionOf(host)} --group-id YOUR_SECURITY_GROUP --protocol tcp --port ${port} --cidr 0.0.0.0/0`).join('\n');
const showGroup = (host: AwsHost): string => `aws ec2 describe-security-groups${regionOf(host)} --group-ids YOUR_SECURITY_GROUP --query 'SecurityGroups[0].IpPermissions'`;

/** The lines for what runs on a cloud that is not a server of one's own; null when the usual lines fit. */
export function cloudRuntime(check: string, subject: GuideSubject, evidence: Record<string, unknown>): GuideDraft | null {
  const { host } = subject;
  switch (check) {
    case 'security.container.env':
      return plainSecrets(subject, words(evidence.names).filter((name) => named(name, 'variable', '')).slice(0, 8));
    case 'security.container.image':
      return pinnedImage(subject, named(words(evidence.images)[0] ?? '', 'image', 'YOUR_IMAGE'));
    case 'security.run.identity':
      return narrowRole(subject, evidence);
    case 'security.run.public':
      return closedToOthers(subject);
    case 'security.instance.settings':
      return saferMachine(subject, evidence);
    default: {
      if (host.type !== 'aws_ecs' && host.type !== 'aws_ecs_task') return null;
      if (check === 'security.container.ports') return hiddenPorts(host, evidence);
      const lines = ECS_FILTERS[check];
      if (!lines) return null;
      const next = newRevision(host, lines.filter);
      const image = check === 'security.container.root' ? [code('dockerfile', 'dockerfile', 'RUN mkdir -p /app && chown -R 10001:10001 /app\nUSER 10001:10001')] : [];
      return { ...next, change: [...image, ...next.change], care: lines.care, links: [DOCS.task] };
    }
  }
}

/** The runtime guides of a server or a cluster, with the lines of a cloud in their place where one runs the resource. */
export function withClouds(guides: Record<string, GuideBuilder>): Record<string, GuideBuilder> {
  return Object.fromEntries(Object.entries(guides).map(([check, build]) => [check, (subject, facts) => cloudRuntime(check, subject, facts.evidence) ?? build(subject, facts)] satisfies [string, GuideBuilder]));
}

type Lines = Pick<GuideDraft, 'change' | 'apply' | 'links'>;

/** Settings of PostgreSQL where a cloud keeps them; null for a server that takes `ALTER SYSTEM`. */
export function cloudParameters({ host }: GuideSubject, settings: Readonly<Record<string, string>>): Lines | null {
  const entries = Object.entries(settings);
  switch (host.type) {
    case 'cloud_sql': {
      const at = `${quoted(host.instance || 'YOUR_INSTANCE')} --project=${quoted(host.project || 'YOUR_PROJECT')}`;
      return { change: [gcloud(`gcloud sql instances describe ${at} --format='value(settings.databaseFlags)'\ngcloud sql instances patch ${at} --database-flags=YOUR_OTHER_FLAGS,${entries.map(([name, value]) => `${name}=${value}`).join(',')}`)], links: [DOCS.sqlFlags] };
    }
    case 'aws_rds': {
      const at = regionOf(host);
      const group = `"$(aws rds describe-db-instances${at} --db-instance-identifier ${quoted(host.name || 'YOUR_DATABASE')} --query 'DBInstances[0].DBParameterGroups[0].DBParameterGroupName' --output text)"`;
      return { change: [aws(`aws rds modify-db-parameter-group${at} --db-parameter-group-name ${group} --parameters ${entries.map(([name, value]) => `ParameterName=${name},ParameterValue=${value === 'on' ? '1' : value},ApplyMethod=immediate`).join(' ')}`)], links: [DOCS.parameters] };
    }
    case 'azure_postgres':
      return { change: [azure(entries.map(([name, value]) => `az postgres flexible-server parameter set --server-name ${quoted(host.name || 'YOUR_SERVER')}${groupOf(host)} --name ${name} --value ${value}`).join('\n'))], links: [DOCS.azureParameters] };
    default:
      return null;
  }
}

export function cloudTransport(subject: GuideSubject): Lines | null {
  const { host } = subject;
  switch (host.type) {
    case 'cloud_sql':
      return { change: [gcloud(`gcloud sql instances patch ${quoted(host.instance || 'YOUR_INSTANCE')} --project=${quoted(host.project || 'YOUR_PROJECT')} --ssl-mode=ENCRYPTED_ONLY`)], links: [DOCS.sqlTls] };
    case 'aws_rds':
      return cloudParameters(subject, { 'rds.force_ssl': 'on' });
    case 'azure_postgres':
      return cloudParameters(subject, { require_secure_transport: 'on' });
    case 'memorystore':
      return { change: [], links: [DOCS.memorystoreTls] };
    case 'aws_elasticache': {
      const change = (mode: string) => aws(`aws elasticache modify-replication-group${regionOf(host)} --replication-group-id ${quoted(host.name || 'YOUR_CACHE')} --transit-encryption-enabled --transit-encryption-mode ${mode} --apply-immediately`);
      return { change: [change('preferred')], apply: [change('required')], links: [DOCS.cacheTls] };
    }
    case 'azure_redis':
      return { change: [azure(`az redis update --name ${quoted(host.name || 'YOUR_CACHE')}${groupOf(host)} --set enableNonSslPort=false minimumTlsVersion=1.2`)], links: [DOCS.azureRedisTls] };
    default:
      return null;
  }
}

export function cloudRedisPassword({ host }: GuideSubject): Lines | null {
  switch (host.type) {
    case 'memorystore':
      return { change: [gcloud(`gcloud redis instances update ${quoted(host.instance || 'YOUR_INSTANCE')} --project=${quoted(host.project || 'YOUR_PROJECT')} --region=${quoted(host.region || 'YOUR_REGION')} --enable-auth`)], links: [DOCS.memorystoreAuth] };
    case 'aws_elasticache':
      return { change: [aws(`aws elasticache modify-replication-group${regionOf(host)} --replication-group-id ${quoted(host.name || 'YOUR_CACHE')} --auth-token NEW_PASSWORD --auth-token-update-strategy SET --apply-immediately`)], links: [DOCS.cacheAuth] };
    case 'azure_redis':
      return { change: [azure(`az redis update --name ${quoted(host.name || 'YOUR_CACHE')}${groupOf(host)} --set redisConfiguration.authnotrequired=false`)], links: [DOCS.azureRedisTls] };
    default:
      return null;
  }
}

/** Taking a server or a database off the internet. */
export function cloudAddress({ host }: GuideSubject, port: string): Lines | null {
  switch (host.type) {
    case 'memorystore':
      return { change: [], links: [DOCS.memorystoreNetwork] };
    case 'cloud_sql':
      return { change: [gcloud(`gcloud sql instances patch ${quoted(host.instance || 'YOUR_INSTANCE')} --project=${quoted(host.project || 'YOUR_PROJECT')} --network=YOUR_NETWORK_NAME --no-assign-ip`)], links: [DOCS.sqlPrivate] };
    case 'aws_rds':
      return { change: [aws(`aws rds modify-db-instance${regionOf(host)} --db-instance-identifier ${quoted(host.name || 'YOUR_DATABASE')} --no-publicly-accessible --apply-immediately`)], links: [DOCS.rdsNetwork] };
    case 'azure_postgres':
      return { change: [azure(`az postgres flexible-server update --name ${quoted(host.name || 'YOUR_SERVER')}${groupOf(host)} --public-access Disabled`)], links: [DOCS.azurePostgresNetwork] };
    case 'azure_redis':
      return { change: [azure(`az redis update --name ${quoted(host.name || 'YOUR_CACHE')}${groupOf(host)} --set publicNetworkAccess=Disabled`)], links: [DOCS.azureRedisTls] };
    case 'aws_ec2':
    case 'aws_ecs':
    case 'aws_elasticache':
      return { change: [aws(closeGroup(host, [port]))], links: [DOCS.groups] };
    case 'azure_vm':
    case 'azure_container_app':
      return { change: [azure(nsgOnly(host, [port]))], links: [DOCS.nsg] };
    default:
      return null;
  }
}

const nsgOnly = (host: AzureHost, ports: readonly string[]): string => `az network nsg rule list --nsg-name YOUR_SECURITY_GROUP${groupOf(host)} --output table\naz network nsg rule update --nsg-name YOUR_SECURITY_GROUP${groupOf(host)} --name YOUR_RULE --source-address-prefixes YOUR_ADDRESS/32 --destination-port-ranges ${ports.join(' ')}`;

/** Closing ports of a machine at the firewall its cloud keeps in front of it. */
export function cloudPorts(subject: GuideSubject, ports: readonly number[]): (Lines & { verify: GuideCode[]; machine: boolean }) | null {
  const { host } = subject;
  const list = ports.length ? ports.map(String) : ['YOUR_PORT'];
  switch (host.type) {
    case 'aws_ec2':
    case 'aws_ecs':
      return { change: [aws(closeGroup(host, list))], verify: [aws(showGroup(host))], links: [DOCS.groups], machine: host.type === 'aws_ec2' };
    case 'azure_vm':
      return { change: [azure(nsgOnly(host, list))], verify: [azure(`az network nsg rule list --nsg-name YOUR_SECURITY_GROUP${groupOf(host)} --output table`)], links: [DOCS.nsg], machine: true };
    case 'cloud_sql':
    case 'memorystore':
    case 'aws_rds':
    case 'aws_elasticache':
    case 'azure_postgres':
    case 'azure_redis':
      return { ...cloudAddress(subject, list[0])!, verify: [], machine: false };
    default:
      return null;
  }
}

/** Finding out why a certificate the cloud keeps was not renewed; `only` when no other place can hold it. */
export function cloudCertificate({ host }: GuideSubject): (Lines & { only: boolean }) | null {
  switch (host.type) {
    case 'cloud_run_service':
      return { change: [gcloud(`gcloud compute ssl-certificates list --project=${quoted(host.project || 'YOUR_PROJECT')}\ngcloud compute ssl-certificates describe YOUR_CERTIFICATE --project=${quoted(host.project || 'YOUR_PROJECT')} --format='get(managed.domainStatus)'`)], links: [DOCS.googleCertificates], only: false };
    case 'cloud_sql': {
      const at = `--instance=${quoted(host.instance || 'YOUR_INSTANCE')} --project=${quoted(host.project || 'YOUR_PROJECT')}`;
      return { change: [gcloud(`gcloud sql ssl server-ca-certs create ${at}`)], apply: [gcloud(`gcloud sql ssl server-ca-certs rotate ${at}`)], links: [DOCS.sqlTls], only: true };
    }
    case 'aws_rds':
      return { change: [aws(`aws rds modify-db-instance${regionOf(host)} --db-instance-identifier ${quoted(host.name || 'YOUR_DATABASE')} --ca-certificate-identifier rds-ca-rsa2048-g1 --apply-immediately`)], links: [DOCS.rdsCertificates], only: true };
    case 'aws_ecs':
    case 'aws_lambda':
      return { change: [aws(`aws acm list-certificates${regionOf(host)} --query 'CertificateSummaryList[].[CertificateArn,DomainName,NotAfter]' --output text\naws acm describe-certificate${regionOf(host)} --certificate-arn YOUR_CERTIFICATE --query 'Certificate.[Status,NotAfter,RenewalSummary.RenewalStatus,DomainValidationOptions[].ResourceRecord]'`)], links: [DOCS.certificates], only: false };
    case 'azure_container_app':
      return { change: [azure(`az containerapp env certificate list --name YOUR_ENVIRONMENT${groupOf(host)}`)], links: [DOCS.appCertificates], only: false };
    case 'azure_app_service':
      return { change: [azure(`az webapp config ssl list${groupOf(host)} --output table\naz webapp config ssl create --hostname YOUR_DOMAIN --name ${siteName(host)}`)], links: [DOCS.siteCertificates], only: false };
    default:
      return null;
  }
}

const byFamily = (ranges: readonly string[]): string[][] => [ranges.filter((range) => !range.includes(':')), ranges.filter((range) => range.includes(':'))].filter((group) => group.length);

/** Keeping addresses out in front of what a cloud runs; null for a server of one's own, nothing where the cloud has no such rule. */
export function cloudWall({ host }: GuideSubject, ranges: readonly string[]): GuideCode[] | null {
  switch (host.type) {
    case 'aws_ec2':
    case 'aws_ecs':
    case 'aws_rds':
    case 'aws_elasticache':
      return [aws(ranges.map((range, index) => `aws ec2 create-network-acl-entry${regionOf(host)} --network-acl-id YOUR_NETWORK_ACL --ingress --rule-number ${index + 1} --protocol -1 --${range.includes(':') ? 'ipv6-cidr-block' : 'cidr-block'} ${range} --rule-action deny`).join('\n'))];
    case 'azure_vm':
      return [azure(byFamily(ranges).map((group, index) => `az network nsg rule create --nsg-name YOUR_SECURITY_GROUP${groupOf(host)} --name block-${group[0].includes(':') ? 'ipv6' : 'ipv4'} --priority ${100 + index} --direction Inbound --access Deny --protocol '*' --source-address-prefixes ${group.join(' ')} --destination-port-ranges '*'`).join('\n'))];
    case 'azure_container_app':
      return [azure(ranges.map((range, index) => `az containerapp ingress access-restriction set --name ${quoted(host.name || 'YOUR_APP')}${groupOf(host)} --rule-name block-${index + 1} --ip-address ${range} --action Deny`).join('\n'))];
    case 'azure_app_service':
      return [azure(ranges.map((range, index) => `az webapp config access-restriction add --name ${siteName(host)} --rule-name block-${index + 1} --ip-address ${range} --action Deny --priority ${100 + index}`).join('\n'))];
    case 'cloud_run_service':
      return [shell(`gcloud compute security-policies rules create 1000 --security-policy=YOUR_POLICY --src-ip-ranges=${ranges.slice(0, 10).join(',')} --action=deny-403`, 'balancer')];
    case 'gce':
      return [gcloud(byFamily(ranges).map((group) => `gcloud compute firewall-rules create block-${group[0].includes(':') ? 'ipv6' : 'ipv4'} --project=${quoted(host.project || 'YOUR_PROJECT')} --network=YOUR_NETWORK_NAME --direction=INGRESS --action=DENY --rules=all --priority=100 --source-ranges=${group.join(',')}`).join('\n'))];
    case 'docker':
    case 'kubernetes':
    case 'none':
      return null;
    default:
      return [];
  }
}

/** The rule of the load balancer that ends the encryption, on the cloud that runs the resource. */
export function cloudTls({ host }: GuideSubject): Pick<Guide, 'change' | 'links'> {
  if (isAwsHost(host)) return { change: [shell(`aws elbv2 modify-listener${regionOf(host)} --listener-arn YOUR_LISTENER --ssl-policy ELBSecurityPolicy-TLS13-1-2-Res-PQ-2025-09`, 'balancer')], links: [DOCS.balancerTls] };
  if (host.type === 'azure_app_service') return { change: [azure(`az webapp config set --name ${siteName(host)} --min-tls-version 1.2`)], links: [DOCS.siteTls] };
  if (isAzureHost(host)) return { change: [shell(`az network application-gateway ssl-policy set --gateway-name YOUR_GATEWAY${groupOf(host)} --policy-type Predefined --name AppGwSslPolicy20220101S`, 'balancer')], links: [DOCS.gatewayTls] };
  return { change: [shell('gcloud compute ssl-policies create modern-tls --profile=MODERN --min-tls-version=1.2\ngcloud compute target-https-proxies update YOUR_PROXY --ssl-policy=modern-tls', 'balancer')], links: [DOCS.googleTls] };
}

/** Starting it again: a command of the cloud, nothing where the cloud does it by itself, and null for a server of one's own. */
export function cloudRestart({ host }: GuideSubject): GuideCode[] | null {
  switch (host.type) {
    case 'memorystore':
    case 'aws_elasticache':
    case 'azure_redis':
    case 'aws_ecs_task':
    case 'azure_container_job':
    case 'cloud_run_job':
      return [];
    case 'cloud_sql':
      return [gcloud(`gcloud sql instances restart ${quoted(host.instance || 'YOUR_INSTANCE')} --project=${quoted(host.project || 'YOUR_PROJECT')}`)];
    case 'aws_rds':
      return [aws(`aws rds reboot-db-instance${regionOf(host)} --db-instance-identifier ${quoted(host.name || 'YOUR_DATABASE')}`)];
    case 'aws_ecs': {
      const { flags, name } = ecsPlace(host);
      return [aws(`aws ecs update-service${flags} --service ${name} --force-new-deployment`)];
    }
    case 'azure_postgres':
      return [azure(`az postgres flexible-server restart --name ${quoted(host.name || 'YOUR_SERVER')}${groupOf(host)}`)];
    case 'azure_container_app':
      return [azure(`az containerapp revision restart --name ${quoted(host.name || 'YOUR_APP')}${groupOf(host)} --revision YOUR_REVISION`)];
    case 'azure_app_service':
      return [azure(`az webapp restart --name ${siteName(host)}`)];
    default:
      return null;
  }
}

/** Bringing a service the cloud runs to another version of its engine; the small updates of managed databases come with the maintenance of the cloud. */
export function cloudVersion({ host }: GuideSubject, { version, image, newMajor }: { version: string; image: string; newMajor: boolean }): GuideDraft | null {
  const major = /^\d+/.exec(version)?.[0] ?? 'YOUR_VERSION';
  switch (host.type) {
    case 'memorystore':
      return { change: [gcloud(`gcloud redis instances upgrade ${quoted(host.instance || 'YOUR_INSTANCE')} --project=${quoted(host.project || 'YOUR_PROJECT')} --region=${quoted(host.region || 'YOUR_REGION')} --redis-version=redis_7_2`)] };
    case 'cloud_sql': {
      const project = ` --project=${quoted(host.project || 'YOUR_PROJECT')}`;
      const at = `${quoted(host.instance || 'YOUR_INSTANCE')}${project}`;
      const backup = `gcloud sql backups create --instance=${at}`;
      if (newMajor) return { change: [gcloud(backup)], apply: [gcloud(`gcloud sql instances patch ${at} --database-version=POSTGRES_${major}`)], links: [DOCS.sqlUpgrade] };
      return { change: [gcloud(`gcloud sql instances describe ${at} --format='value(availableMaintenanceVersions)'\n${backup}`)], apply: [gcloud(`gcloud sql instances patch ${at} --maintenance-version=YOUR_VERSION`)], links: [DOCS.sqlMaintenance] };
    }
    case 'aws_rds': {
      const at = `${regionOf(host)} --db-instance-identifier ${quoted(host.name || 'YOUR_DATABASE')}`;
      const targets = `aws rds describe-db-engine-versions${regionOf(host)} --engine postgres --engine-version "$(aws rds describe-db-instances${at} --query 'DBInstances[0].EngineVersion' --output text)" --query 'DBEngineVersions[0].ValidUpgradeTarget[].EngineVersion'`;
      return { change: [aws(`${targets}\naws rds create-db-snapshot${at} --db-snapshot-identifier before-upgrade\naws rds wait db-snapshot-available${regionOf(host)} --db-snapshot-identifier before-upgrade`)], apply: [aws(`aws rds modify-db-instance${at} --engine-version ${version}${newMajor ? ' --allow-major-version-upgrade' : ''} --apply-immediately`)], links: [DOCS.rdsUpgrade] };
    }
    case 'aws_elasticache':
      return { change: [aws(`aws elasticache describe-cache-engine-versions${regionOf(host)} --query 'CacheEngineVersions[].[Engine,EngineVersion]' --output text`)], apply: [aws(`aws elasticache modify-replication-group${regionOf(host)} --replication-group-id ${quoted(host.name || 'YOUR_CACHE')} --engine-version YOUR_VERSION --apply-immediately`)], links: [DOCS.cacheUpgrade] };
    case 'azure_postgres': {
      const at = `--name ${quoted(host.name || 'YOUR_SERVER')}${groupOf(host)}`;
      if (newMajor) return { change: [azure(`az postgres flexible-server upgrade ${at} --version ${major}`)], links: [DOCS.azurePostgresUpgrade] };
      return { change: [azure(`az postgres flexible-server update ${at} --maintenance-window "Sun:23:30"`)], links: [DOCS.azureMaintenance] };
    }
    case 'azure_redis':
      return { change: [], links: [DOCS.azureRedisVersion] };
    case 'aws_ecs': {
      const [, name, tag] = /([^/:]+):([^:]+)$/.exec(image) ?? ['', image, 'YOUR_VERSION'];
      return newRevision(host, `(.containerDefinitions[] | select(.image | test("(^|/)${name}([:@]|$)"))).image |= sub("(:[^:/@]+)?(@.*)?$"; ":${tag}")`);
    }
    case 'azure_container_app':
      return { change: [azure(`az containerapp update --name ${quoted(host.name || 'YOUR_APP')}${groupOf(host)} --image ${image}`)] };
    default:
      return null;
  }
}
