import type { AwsHost, AzureHost, HostTarget } from '@/core/hosts/target';
import { isAwsHost, isAzureHost } from '@/core/hosts/target';
import { arnName } from '@/core/aws/places';
import type { XmlElement } from '@/core/aws/xml';
import { xmlList, xmlText } from '@/core/aws/xml';
import { AZURE_API, azureSiteId } from '@/core/azure/places';
import type { RoleAssignment } from '@/core/cloudsec/azure';
import { wideRoles } from '@/core/cloudsec/azure';
import type { CheckOutcome } from '@/core/security/checks';
import { skipped } from '@/core/security/checks';
import { publicRunOutcome } from '@/core/security/products';
import type { RuntimeFacts } from '@/core/security/runtime';
import { cloudRunFacts, dockerFacts, identityOutcome, instanceFacts, instanceOutcomes, networkPolicies, networkPolicyOutcome, podFacts } from '@/core/security/runtime';
import { appFacts, appOpenToAll, azureIdentities, ec2Facts, ecsFacts, instanceProfile, lambdaFacts, machineOutcome, roleOutcome, siteFacts, siteOpenToAll, strongPolicies, vmFacts } from '@/core/security/runtime-clouds';
import type { AwsPlace } from '@/services/aws/client';
import { awsQuery } from '@/services/aws/client';
import { ec2Instance } from '@/services/aws/ec2';
import { ecsService, taskDefinition } from '@/services/aws/ecs';
import { lambdaFunction, lambdaUrls } from '@/services/aws/lambda';
import { siteConfig, siteSettings, webSite } from '@/services/azure/app-service';
import { azureCall, azurePages } from '@/services/azure/client';
import { containerApp } from '@/services/azure/container-apps';
import { containerJob } from '@/services/azure/container-jobs';
import { azureMachineOf, azureVm } from '@/services/azure/vm';
import { containersOf, dockerGet } from '@/services/docker/engine';
import { gcpFetch } from '@/services/gcp/auth';
import { cloudRunJob } from '@/services/gcp/jobs';
import { cloudRunPath, cloudRunResource } from '@/services/gcp/run';
import type { Reachable } from '@/services/hosts/access';
import { kubeJson, workloadOf } from '@/services/kubernetes/api';

export interface RuntimeRead {
  facts: RuntimeFacts[];
  extra: CheckOutcome[];
}

const MANAGED_STORES = new Set<HostTarget['type']>(['cloud_sql', 'memorystore', 'aws_rds', 'aws_elasticache', 'azure_postgres', 'azure_redis']);
const NO_CLUSTER = skipped('security.kubernetes.network', 'platform');

/** The policies of a role that open the whole account; null when the connection may not read them. */
async function strongRole(place: AwsPlace, role: string): Promise<string[] | null> {
  if (!role) return [];
  return awsQuery(place, 'iam', 'ListAttachedRolePolicies', { RoleName: role })
    .then((found) => strongPolicies(xmlList(found, 'AttachedPolicies').map((item) => xmlText(item, 'PolicyArn'))))
    .catch(() => null);
}

async function awsRole(place: AwsPlace, role: string): Promise<CheckOutcome> {
  return roleOutcome(role, await strongRole(place, role));
}

async function profileRole(place: AwsPlace, instance: XmlElement): Promise<CheckOutcome> {
  const name = instanceProfile(instance);
  if (!name) return roleOutcome('', []);
  const role = await awsQuery(place, 'iam', 'GetInstanceProfile', { InstanceProfileName: name })
    .then((found) => xmlText(xmlList(found, 'InstanceProfile', 'Roles')[0], 'RoleName'))
    .catch(() => null);
  return role === null ? roleOutcome(name, null) : awsRole(place, role);
}

async function awsFacts(target: Reachable, host: AwsHost): Promise<RuntimeRead | null> {
  const place = { credentialId: target.credentialId, region: host.region };
  switch (host.type) {
    case 'aws_ecs': {
      const service = await ecsService(place, host);
      if (!service.taskDefinition) return null;
      const { definition } = await taskDefinition(place, service.taskDefinition);
      return { facts: ecsFacts(definition, service), extra: [await awsRole(place, arnName(definition.taskRoleArn ?? '')), NO_CLUSTER] };
    }
    case 'aws_ecs_task': {
      const { definition } = await taskDefinition(place, host.name);
      return { facts: ecsFacts(definition), extra: [await awsRole(place, arnName(definition.taskRoleArn ?? '')), NO_CLUSTER] };
    }
    case 'aws_lambda': {
      const found = await lambdaFunction(place, host);
      const [role, open] = await Promise.all([
        awsRole(place, arnName(found.Configuration?.Role ?? '')),
        target.kind === 'worker' ? lambdaUrls(place, host).then((urls) => urls.some((url) => url.AuthType === 'NONE')).catch(() => null) : null,
      ]);
      return { facts: lambdaFacts(found), extra: [role, NO_CLUSTER, ...(target.kind === 'worker' ? [publicRunOutcome({ ingressAll: true, anyone: open })] : [])] };
    }
    case 'aws_ec2': {
      const instance = await ec2Instance(place, host);
      return { facts: [], extra: [machineOutcome(target.kind, ec2Facts(instance)), await profileRole(place, instance)] };
    }
    default:
      return null;
  }
}

async function azureRole(target: Reachable, host: AzureHost, resource: unknown): Promise<CheckOutcome> {
  const identities = azureIdentities(resource);
  if (!identities.length) return roleOutcome('', []);
  const read = await Promise.all(
    identities.map(({ id }) =>
      azurePages<RoleAssignment>(target.credentialId, `/subscriptions/${host.subscription}/providers/Microsoft.Authorization/roleAssignments`, { version: AZURE_API.roles, query: { $filter: `principalId eq '${id}'` } })
        .then((assignments) => wideRoles(host.subscription, assignments))
        .catch(() => null),
    ),
  );
  const strong = read.findIndex((roles) => roles?.length);
  if (strong >= 0) return roleOutcome(identities[strong].name, read[strong], identities[strong].id);
  return roleOutcome(identities.map((identity) => identity.name).join(', '), read.includes(null) ? null : []);
}

interface SignIn {
  properties?: { platform?: { enabled?: boolean }; globalValidation?: { requireAuthentication?: boolean; unauthenticatedClientAction?: string } };
}

/** Whether somebody who has not signed in gets through; null when the connection may not read that. */
function lettingAnyone(target: Reachable, id: string, version: string): Promise<boolean | null> {
  return azureCall<SignIn>(target.credentialId, id, { version })
    .then(({ properties: { platform, globalValidation: rule } = {} }) => !(platform?.enabled === true && rule?.requireAuthentication !== false && rule?.unauthenticatedClientAction !== 'AllowAnonymous'))
    .catch((error: { status?: number }) => (error.status === 404 ? true : null));
}

async function azureFacts(target: Reachable, host: AzureHost): Promise<RuntimeRead | null> {
  const { credentialId } = target;
  const worker = target.kind === 'worker';
  switch (host.type) {
    case 'azure_container_app': {
      const app = await containerApp(credentialId, host);
      const [role, anyone] = await Promise.all([azureRole(target, host, app), worker && appOpenToAll(app) && app.id ? lettingAnyone(target, `${app.id}/authConfigs/current`, AZURE_API.app) : false]);
      return { facts: appFacts(app.properties?.template), extra: [role, NO_CLUSTER, ...(worker ? [publicRunOutcome({ ingressAll: appOpenToAll(app), anyone })] : [])] };
    }
    case 'azure_container_job': {
      const job = await containerJob(credentialId, host);
      return { facts: appFacts(job.properties?.template), extra: [await azureRole(target, host, job), NO_CLUSTER] };
    }
    case 'azure_app_service': {
      const [site, config, settings] = await Promise.all([webSite(credentialId, host), siteConfig(credentialId, host).catch(() => undefined), siteSettings(credentialId, host).catch(() => null)]);
      const ownKeys = /functionapp/i.test(site.kind ?? '');
      const [role, anyone] = await Promise.all([azureRole(target, host, site), worker && !ownKeys && siteOpenToAll(config) ? lettingAnyone(target, `${azureSiteId(host)}/config/authsettingsV2`, AZURE_API.web) : false]);
      const open = !worker ? [] : ownKeys ? [skipped('security.run.public', 'platform')] : [publicRunOutcome({ ingressAll: siteOpenToAll(config), anyone })];
      return { facts: siteFacts(site, config, settings ?? {}), extra: [role, NO_CLUSTER, ...open, ...(settings ? [] : [skipped('security.container.env', 'privilege')])] };
    }
    case 'azure_vm': {
      const vm = await azureVm(credentialId, host);
      const outside = await azureMachineOf(credentialId, host).then((machine) => machine.publicAddress).catch(() => '');
      return { facts: [], extra: [machineOutcome(target.kind, vmFacts(vm, outside)), await azureRole(target, host, vm)] };
    }
    default:
      return null;
  }
}

async function cloudRunRead(target: Reachable, host: Extract<HostTarget, { type: 'cloud_run_service' | 'cloud_run_worker_pool' }>): Promise<RuntimeRead> {
  const kind = host.type === 'cloud_run_service' ? 'service' : 'workerPool';
  const service = await cloudRunResource(target.credentialId, host, kind);
  const template = (service.template ?? {}) as { serviceAccount?: string };
  const extra: CheckOutcome[] = [identityOutcome(template.serviceAccount ?? '', true, true), NO_CLUSTER];
  if (target.kind === 'worker') {
    if (kind === 'workerPool') extra.push(skipped('security.run.public', 'platform'));
    else {
      const ingress = (service.ingress as string | undefined) ?? 'INGRESS_TRAFFIC_ALL';
      const anyone = await gcpFetch<{ bindings?: { role: string; members?: string[] }[] }>(target.credentialId, `https://run.googleapis.com/v2/${cloudRunPath(host, kind)}:getIamPolicy`, { quotaProject: host.project })
        .then((policy) => (policy.bindings ?? []).some((binding) => /run\.(invoker|admin)$/.test(binding.role) && (binding.members ?? []).some((member) => member === 'allUsers' || member === 'allAuthenticatedUsers')))
        .catch(() => null);
      extra.push(publicRunOutcome({ ingressAll: ingress === 'INGRESS_TRAFFIC_ALL', anyone }));
    }
  }
  return { facts: cloudRunFacts(service), extra };
}

async function cloudRunJobRead(target: Reachable, host: Extract<HostTarget, { type: 'cloud_run_job' }>): Promise<RuntimeRead> {
  const job = await cloudRunJob(target.credentialId, host);
  return { facts: cloudRunFacts(job), extra: [identityOutcome(job.template?.template?.serviceAccount ?? '', true, true), skipped('security.run.public', 'platform'), NO_CLUSTER] };
}

/** How a resource is run, wherever that is; null when nobody told wizmoni, `managed` when the cloud keeps it out of reach. */
export async function runtimeRead(target: Reachable): Promise<RuntimeRead | 'managed' | null> {
  const { host } = target;
  if (target.docker) {
    const containers = await containersOf(target.docker, target.platformSecret);
    const running = containers.filter((item) => item.State === 'running');
    const picked = (running.length ? running : containers).slice(0, 5);
    const facts = await Promise.all(picked.map(async (item) => dockerFacts(await dockerGet<unknown>(target.docker!, target.platformSecret, `/containers/${encodeURIComponent(item.Id)}/json`))));
    return { facts, extra: [skipped('security.run.identity', 'platform'), skipped('security.kubernetes.network', 'notApplicable')] };
  }
  if (target.kube) {
    const workload = await workloadOf(target.kube, target.platformSecret);
    const namespace = target.kube.namespace || 'default';
    const policies = await kubeJson<unknown>(target.kube, target.platformSecret, `/apis/networking.k8s.io/v1/namespaces/${encodeURIComponent(namespace)}/networkpolicies`)
      .then(networkPolicies)
      .catch(() => null);
    return { facts: podFacts(workload.spec?.template?.spec, workload.metadata?.name ?? target.name), extra: [skipped('security.run.identity', 'platform'), networkPolicyOutcome(policies, workload.spec?.template?.metadata?.labels ?? {}, namespace)] };
  }
  if (host.type === 'cloud_run_service' || host.type === 'cloud_run_worker_pool') return cloudRunRead(target, host);
  if (host.type === 'cloud_run_job') return cloudRunJobRead(target, host);
  if (host.type === 'gce') {
    const instance = await gcpFetch<unknown>(target.credentialId, `https://compute.googleapis.com/compute/v1/projects/${host.project}/zones/${host.zone}/instances/${host.instance}`, { quotaProject: host.project });
    return { facts: [], extra: instanceOutcomes(target.kind, instanceFacts(instance)) };
  }
  if (MANAGED_STORES.has(host.type)) return 'managed';
  return isAwsHost(host) ? awsFacts(target, host) : isAzureHost(host) ? azureFacts(target, host) : null;
}
