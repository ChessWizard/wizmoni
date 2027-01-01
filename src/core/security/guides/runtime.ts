import type { Guide, GuideBuilder, GuideCode, GuideSubject } from './model';
import { accountId, code, named, quoted, records, shell, slug, textOf, words } from './model';
import { withClouds } from './clouds';
import { compose, composeUp, containerName, kubectl, onKubernetes, runFlags, vmFlags, workloadPatch } from './places';

const DOCS = {
  dockerSecurity: { name: 'Docker: security', url: 'https://docs.docker.com/engine/security/' },
  composeService: { name: 'Docker Compose: service settings', url: 'https://docs.docker.com/reference/compose-file/services/' },
  composeSecrets: { name: 'Docker Compose: secrets', url: 'https://docs.docker.com/compose/how-tos/use-secrets/' },
  buildPractices: { name: 'Docker: building images well', url: 'https://docs.docker.com/build/building/best-practices/' },
  podSecurity: { name: 'Kubernetes: security context', url: 'https://kubernetes.io/docs/tasks/configure-pod-container/security-context/' },
  podStandards: { name: 'Kubernetes: pod security standards', url: 'https://kubernetes.io/docs/concepts/security/pod-security-standards/' },
  resources: { name: 'Kubernetes: requests and limits', url: 'https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/' },
  kubeSecrets: { name: 'Kubernetes: secrets', url: 'https://kubernetes.io/docs/concepts/configuration/secret/' },
  accounts: { name: 'Kubernetes: service accounts', url: 'https://kubernetes.io/docs/tasks/configure-pod-container/configure-service-account/' },
  policies: { name: 'Kubernetes: network policies', url: 'https://kubernetes.io/docs/concepts/services-networking/network-policies/' },
  runSecrets: { name: 'Cloud Run: secrets', url: 'https://docs.cloud.google.com/run/docs/configuring/services/secrets' },
  runIdentity: { name: 'Cloud Run: service identity', url: 'https://docs.cloud.google.com/run/docs/securing/service-identity' },
  runIngress: { name: 'Cloud Run: ingress settings', url: 'https://docs.cloud.google.com/run/docs/securing/ingress' },
  vmAccount: { name: 'Compute Engine: change the service account', url: 'https://docs.cloud.google.com/compute/docs/access/create-enable-service-accounts-for-instances' },
  osLogin: { name: 'Compute Engine: OS Login', url: 'https://docs.cloud.google.com/compute/docs/oslogin/set-up-oslogin' },
  shielded: { name: 'Compute Engine: Shielded VM', url: 'https://docs.cloud.google.com/compute/shielded-vm/docs/modifying-shielded-vm' },
  images: { name: 'Docker: image digests', url: 'https://docs.docker.com/dhi/explore/security-concepts/digests/' },
} as const;

const composeLinks = [DOCS.composeService];

function place(subject: GuideSubject, lines: { compose: string; after?: string; pod?: string; container?: string }): Pick<Guide, 'change' | 'apply' | 'links'> {
  if (onKubernetes(subject)) {
    const { change, apply } = workloadPatch(subject, { pod: lines.pod, container: lines.container });
    return { change: [change], apply: [apply], links: [DOCS.podSecurity] };
  }
  return { change: [compose(subject, lines.compose, lines.after)], apply: [composeUp(subject)], links: [...composeLinks] };
}

const inspect = (subject: GuideSubject, format: string): GuideCode => shell(`docker inspect --format '${format}' ${containerName(subject)}`);

const podField = (subject: GuideSubject, path: string): GuideCode => {
  const { host } = subject;
  const target = host.type === 'kubernetes' ? `${host.workload} ${quoted(host.name || 'YOUR_WORKLOAD')}` : 'deployment YOUR_WORKLOAD';
  const own = host.type === 'kubernetes' && host.workload === 'cronjob' ? path.replaceAll('.spec.template.spec', '.spec.jobTemplate.spec.template.spec') : path;
  return shell(`${kubectl(subject)} get ${target} --output jsonpath='${own}'`);
};

const verified = (subject: GuideSubject, format: string, path: string): GuideCode[] => [onKubernetes(subject) ? podField(subject, path) : inspect(subject, format)];

function portNumbers(evidence: Record<string, unknown>): string[] {
  return [...new Set(records(evidence.ports).map((item) => textOf(item.port)).filter((port) => /^\d+$/.test(port)))].slice(0, 8);
}

export const runtimeGuides: Record<string, GuideBuilder> = withClouds({
  'security.container.ports': (subject, { evidence }) => {
    const ports = portNumbers(evidence);
    if (onKubernetes(subject)) {
      const { change, apply } = workloadPatch(subject, { container: `ports:\n${(ports.length ? ports : ['YOUR_PORT']).map((port) => `  - containerPort: ${port}\n    hostPort: null`).join('\n')}` });
      return { change: [change], apply: [apply], verify: [podField(subject, '{.spec.template.spec.containers[*].ports}')], care: 'address', links: [DOCS.podStandards] };
    }
    return {
      change: [compose(subject, `ports:\n${(ports.length ? ports : ['YOUR_PORT']).map((port) => `  - "127.0.0.1:${port}:${port}"`).join('\n')}`)],
      apply: [composeUp(subject)],
      verify: [shell(`docker port ${containerName(subject)}`)],
      care: 'address',
      links: composeLinks,
    };
  },
  'security.container.privileged': (subject) => ({
    ...place(subject, { compose: 'privileged: false\ncap_drop:\n  - ALL\ncap_add:\n  - YOUR_CAPABILITY', container: 'securityContext:\n  privileged: false\n  capabilities:\n    drop: ["ALL"]\n    add: ["YOUR_CAPABILITY"]' }),
    verify: verified(subject, '{{.HostConfig.Privileged}} {{.HostConfig.CapAdd}} {{range .Mounts}}{{.Source}} {{end}}', '{.spec.template.spec.containers[*].securityContext}'),
    care: 'rights',
    links: [onKubernetes(subject) ? DOCS.podStandards : DOCS.dockerSecurity],
  }),
  'security.container.root': (subject) => ({
    change: [
      code('dockerfile', 'dockerfile', 'RUN mkdir -p /app && chown -R 10001:10001 /app\nUSER 10001:10001'),
      ...place(subject, { compose: 'user: "10001:10001"', pod: 'securityContext:\n  runAsNonRoot: true\n  runAsUser: 10001\n  runAsGroup: 10001\n  fsGroup: 10001' }).change,
    ],
    apply: place(subject, { compose: '', pod: '' }).apply,
    verify: verified(subject, '{{.Config.User}}', '{.spec.template.spec.securityContext}'),
    care: 'files',
    links: [onKubernetes(subject) ? DOCS.podSecurity : DOCS.buildPractices],
  }),
  'security.container.limits': (subject) => ({
    ...place(subject, { compose: 'mem_limit: YOUR_LIMIT', container: 'resources:\n  requests:\n    memory: YOUR_USUAL_USE\n  limits:\n    memory: YOUR_LIMIT' }),
    verify: verified(subject, '{{.HostConfig.Memory}}', '{.spec.template.spec.containers[*].resources}'),
    care: 'memory',
    links: [onKubernetes(subject) ? DOCS.resources : DOCS.composeService],
  }),
  'security.container.env': (subject, { evidence }) => {
    const names = words(evidence.names).filter((name) => named(name, 'variable', '')).slice(0, 8);
    const list = names.length ? names : ['YOUR_SECRET'];
    const run = runFlags(subject);
    if (run) {
      return {
        change: [shell(list.map((name) => `printf %s "YOUR_VALUE" | gcloud secrets create ${quoted(name)} --data-file=-`).join('\n'), 'gcloud'), shell(`gcloud run ${run.group} update ${run.service} ${run.flags} --remove-env-vars=${list.map(quoted).join(',')}\ngcloud run ${run.group} update ${run.service} ${run.flags} --update-secrets=${list.map((name) => quoted(`${name}=${name}:latest`)).join(',')}`, 'gcloud')],
        care: 'secrets',
        links: [DOCS.runSecrets],
      };
    }
    if (onKubernetes(subject)) {
      const secret = `${slug(subject.name)}-secrets`;
      const { change, apply } = workloadPatch(subject, { container: `env:\n${list.map((name) => `  - name: ${name}\n    value: null\n    valueFrom:\n      secretKeyRef:\n        name: ${secret}\n        key: ${name}`).join('\n')}` });
      return { change: [shell(`${kubectl(subject)} create secret generic ${secret} --from-env-file=secrets.env`), change], apply: [apply], verify: [podField(subject, '{.spec.template.spec.containers[*].env[*].name}')], care: 'secrets', links: [DOCS.kubeSecrets] };
    }
    const files = list.map((name) => ({ name, file: name.toLowerCase() }));
    return {
      change: [compose(subject, `environment:\n${files.map(({ name, file }) => `  ${name}_FILE: /run/secrets/${file}`).join('\n')}\nsecrets:\n${files.map(({ file }) => `  - ${file}`).join('\n')}`, `secrets:\n${files.map(({ file }) => `  ${file}:\n    file: ./secrets/${file}`).join('\n')}`)],
      apply: [composeUp(subject)],
      verify: [inspect(subject, '{{range .Config.Env}}{{println .}}{{end}}')],
      care: 'secrets',
      links: [DOCS.composeSecrets],
    };
  },
  'security.container.writable': (subject) => ({
    ...place(subject, { compose: 'read_only: true\ntmpfs:\n  - /tmp', pod: 'volumes:\n  - name: tmp\n    emptyDir: {}', container: 'securityContext:\n  readOnlyRootFilesystem: true\nvolumeMounts:\n  - name: tmp\n    mountPath: /tmp' }),
    verify: verified(subject, '{{.HostConfig.ReadonlyRootfs}}', '{.spec.template.spec.containers[*].securityContext.readOnlyRootFilesystem}'),
    care: 'files',
  }),
  'security.container.privilege_gain': (subject) => ({
    ...place(subject, { compose: 'security_opt:\n  - no-new-privileges:true', container: 'securityContext:\n  allowPrivilegeEscalation: false' }),
    verify: verified(subject, '{{.HostConfig.SecurityOpt}}', '{.spec.template.spec.containers[*].securityContext.allowPrivilegeEscalation}'),
    care: 'container',
  }),
  'security.container.namespaces': (subject) => ({
    ...place(subject, { compose: 'network_mode: bridge\nipc: private\nports:\n  - "127.0.0.1:YOUR_PORT:YOUR_PORT"', pod: 'hostNetwork: false\nhostPID: false\nhostIPC: false' }),
    verify: verified(subject, '{{.HostConfig.NetworkMode}} {{.HostConfig.PidMode}} {{.HostConfig.IpcMode}} {{.HostConfig.Devices}}', '{.spec.template.spec.hostNetwork} {.spec.template.spec.hostPID} {.spec.template.spec.hostIPC}'),
    care: 'address',
    links: [onKubernetes(subject) ? DOCS.podStandards : DOCS.composeService],
  }),
  'security.container.image': (subject, { evidence }) => {
    const image = named(words(evidence.images)[0] ?? '', 'image', 'YOUR_IMAGE');
    const bare = image.replace(/:latest$/, '');
    return {
      change: [shell(`docker pull ${quoted(image)}\ndocker image inspect --format '{{index .RepoDigests 0}}' ${quoted(image)}`, 'value'), ...place(subject, { compose: `image: ${bare}@sha256:YOUR_DIGEST`, container: `image: ${bare}@sha256:YOUR_DIGEST` }).change],
      apply: place(subject, { compose: '', container: 'image: x' }).apply,
      verify: verified(subject, '{{.Config.Image}}', '{.spec.template.spec.containers[*].image}'),
      care: 'container',
      links: [DOCS.images],
    };
  },
  'security.kubernetes.token': (subject) => {
    const { change, apply } = workloadPatch(subject, { pod: 'automountServiceAccountToken: false' });
    return { change: [change], apply: [apply], verify: [podField(subject, '{.spec.template.spec.automountServiceAccountToken}')], care: 'container', links: [DOCS.accounts] };
  },
  'security.kubernetes.network': (subject, { params, evidence }) => {
    const namespace = named(textOf(evidence.namespace) || textOf(params.namespace) || 'default', 'label', 'YOUR_NAMESPACE');
    const { host } = subject;
    const name = named(host.type === 'kubernetes' ? host.name : '', 'label', slug(subject.name));
    const target = host.type === 'kubernetes' ? `${host.workload} ${quoted(host.name || 'YOUR_WORKLOAD')}` : 'deployment YOUR_WORKLOAD';
    return {
      change: [
        shell(`kubectl -n ${quoted(namespace)} get ${target} --output jsonpath='{.spec.template.metadata.labels}'`, 'value'),
        code('network', 'yaml', `apiVersion: networking.k8s.io/v1\nkind: NetworkPolicy\nmetadata:\n  name: ${name}\n  namespace: ${namespace}\nspec:\n  podSelector:\n    matchLabels:\n      app: YOUR_LABEL\n  policyTypes:\n    - Ingress\n  ingress:\n    - from:\n        - podSelector:\n            matchLabels:\n              app: YOUR_CALLER\n      ports:\n        - protocol: TCP\n          port: YOUR_PORT`),
      ],
      apply: [shell('kubectl apply -f network-policy.yaml')],
      verify: [shell(`kubectl -n ${quoted(namespace)} describe networkpolicy ${quoted(name)}`)],
      care: 'network',
      links: [DOCS.policies],
    };
  },
  'security.instance.settings': (subject, { params, evidence }) => {
    const name = quoted(textOf(evidence.name) || textOf(params.name) || (subject.host.type === 'gce' ? subject.host.instance : '') || 'YOUR_MACHINE');
    const flags = vmFlags(subject);
    const meta = [...(evidence.serialPort === true ? ['serial-port-enable=FALSE'] : []), ...(evidence.osLogin === false ? ['enable-oslogin=TRUE'] : [])];
    const outside = words(evidence.outside).length > 0 && subject.kind !== null && ['postgres', 'redis', 'clickhouse', 'nats'].includes(subject.kind);
    const change = [
      ...(meta.length ? [shell(`gcloud compute instances add-metadata ${name}${flags} --metadata=${meta.join(',')}`, 'gcloud')] : []),
      ...(outside ? [shell(`gcloud compute instances delete-access-config ${name}${flags}`, 'gcloud')] : []),
      ...(evidence.secureBoot === false ? [shell(`gcloud compute instances stop ${name}${flags}\ngcloud compute instances update ${name}${flags} --shielded-secure-boot --shielded-vtpm --shielded-integrity-monitoring\ngcloud compute instances start ${name}${flags}`, 'gcloud')] : []),
    ];
    return {
      change: change.length ? change : [shell(`gcloud compute instances add-metadata ${name}${flags} --metadata=serial-port-enable=FALSE,enable-oslogin=TRUE`, 'gcloud')],
      verify: [shell(`gcloud compute instances describe ${name}${flags} --format='yaml(metadata.items,networkInterfaces[].accessConfigs,shieldedInstanceConfig)'`, 'gcloud')],
      care: 'machine',
      links: [DOCS.osLogin, DOCS.shielded],
    };
  },
  'security.run.identity': (subject) => {
    const account = accountId(subject.name, 'run');
    const run = runFlags(subject);
    const project = subject.host.type === 'gce' || run ? quoted(('project' in subject.host && subject.host.project) || 'YOUR_PROJECT') : 'YOUR_PROJECT';
    const email = `${account}@${project}.iam.gserviceaccount.com`;
    const attach = run
      ? `gcloud run ${run.group} update ${run.service} ${run.flags} --service-account=${email}`
      : `gcloud compute instances stop ${quoted(subject.host.type === 'gce' ? subject.host.instance || 'YOUR_MACHINE' : 'YOUR_MACHINE')}${vmFlags(subject)}\ngcloud compute instances set-service-account ${quoted(subject.host.type === 'gce' ? subject.host.instance || 'YOUR_MACHINE' : 'YOUR_MACHINE')}${vmFlags(subject)} --service-account=${email} --scopes=cloud-platform\ngcloud compute instances start ${quoted(subject.host.type === 'gce' ? subject.host.instance || 'YOUR_MACHINE' : 'YOUR_MACHINE')}${vmFlags(subject)}`;
    return {
      change: [shell(`gcloud iam service-accounts create ${account} --project=${project}\ngcloud projects add-iam-policy-binding ${project} --member=serviceAccount:${email} --role=roles/YOUR_ROLE`, 'gcloud'), shell(attach, 'gcloud')],
      care: run ? 'cloudRights' : 'machine',
      links: [run ? DOCS.runIdentity : DOCS.vmAccount],
    };
  },
  'security.run.public': (subject) => {
    const run = runFlags(subject) ?? { service: 'YOUR_SERVICE', flags: '--project=YOUR_PROJECT --region=YOUR_REGION', group: 'services' as const };
    return {
      change: [
        shell(`gcloud run services add-iam-policy-binding ${run.service} ${run.flags} --member=serviceAccount:YOUR_CALLER --role=roles/run.invoker\ngcloud run services remove-iam-policy-binding ${run.service} ${run.flags} --member=allUsers --role=roles/run.invoker`, 'gcloud'),
        shell(`gcloud run services update ${run.service} ${run.flags} --ingress=internal`, 'gcloud'),
      ],
      verify: [shell(`gcloud run services get-iam-policy ${run.service} ${run.flags}`, 'gcloud')],
      care: 'cloudRun',
      links: [DOCS.runIngress],
    };
  },
});
