import { CLOUD_IDS } from '../../providers/registry';
import type { OpenRule } from './cloud';
import { CLOUD_LINKS, DOOR_WAYS, cloudIn, cloudShell } from './cloud';
import { cloudPorts } from './clouds';
import type { GuideBuilder, GuideCode, GuideDraft } from './model';
import { accountId, code, named, options, portOf, quoted, records, shell, textOf, words } from './model';
import { serviceName } from './places';

const DOCS = {
  firewall: { name: 'Google Cloud: VPC firewall rules', url: 'https://docs.cloud.google.com/firewall/docs/using-firewalls' },
  iap: { name: 'Google Cloud: Identity-Aware Proxy for TCP', url: 'https://docs.cloud.google.com/iap/docs/using-tcp-forwarding' },
  accountKeys: { name: 'Google Cloud: service account keys', url: 'https://docs.cloud.google.com/iam/docs/best-practices-for-managing-service-account-keys' },
  spf: { name: 'RFC 7208: Sender Policy Framework', url: 'https://www.rfc-editor.org/info/rfc7208/' },
  dmarc: { name: 'dmarc.org: overview', url: 'https://dmarc.org/overview/' },
  caa: { name: 'Let’s Encrypt: CAA', url: 'https://letsencrypt.org/docs/caa/' },
  takeover: { name: 'OWASP: subdomain takeover', url: 'https://wstg.owasp.org/latest/06-Configuration_and_Deployment_Management/08-Subdomain_Takeover/' },
  secureUse: { name: 'GitHub Actions: secure use', url: 'https://docs.github.com/en/actions/reference/security/secure-use' },
  token: { name: 'GitHub Actions: workflow permissions', url: 'https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#permissions' },
  dependabotActions: { name: 'Dependabot: keeping actions up to date', url: 'https://docs.github.com/en/code-security/how-tos/secure-your-supply-chain/secure-your-dependencies/auto-update-actions' },
  gitlabCi: { name: 'GitLab: CI/CD security', url: 'https://docs.gitlab.com/ci/pipeline_security/' },
  branch: { name: 'GitHub: protected branches', url: 'https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches' },
  gitlabBranch: { name: 'GitLab: protected branches', url: 'https://docs.gitlab.com/user/project/repository/branches/protected/' },
  secretScanning: { name: 'GitHub: resolving secret alerts', url: 'https://docs.github.com/en/code-security/how-tos/manage-security-alerts/manage-secret-scanning-alerts/resolving-alerts' },
  backups: { name: 'NCSC: offline backups in an online world', url: 'https://www.ncsc.gov.uk/blog-post/offline-backups-in-an-online-world' },
} as const;

const gcloud = (body: string): GuideCode => shell(body, 'gcloud');

function portList(value: unknown): number[] {
  return textOf(value)
    .split(/[^\d]+/)
    .map(Number)
    .filter((port) => port > 0 && port < 65_536);
}

const REMOTE_PORTS = new Set([22, 3389]);

function googleDoors(found: readonly OpenRule[]): Pick<GuideDraft, 'change' | 'verify' | 'links'> {
  const project = (item: OpenRule) => `--project=${quoted(item.account || 'YOUR_PROJECT')}`;
  const rules = [...new Set(found.map((item) => `${quoted(item.rule || 'YOUR_RULE')} ${project(item)}`))];
  const remote = found.filter((item) => item.remote.length);
  const tunnels = [...new Set(remote.map(project))].map((flag) => {
    const ports = [...new Set(remote.filter((item) => project(item) === flag).flatMap((item) => item.remote))].sort((a, b) => a - b);
    return `gcloud compute firewall-rules create allow-iap ${flag} --network=YOUR_NETWORK_NAME --direction=INGRESS --allow=${ports.map((port) => `tcp:${port}`).join(',')} --source-ranges=35.235.240.0/20`;
  });
  return {
    change: [
      gcloud(rules.map((rule) => `gcloud compute firewall-rules update ${rule} --source-ranges=YOUR_ADDRESS/32`).join('\n')),
      ...(remote.length ? [gcloud([...tunnels, `gcloud compute ssh ${quoted(remote[0].name || 'YOUR_MACHINE')} ${project(remote[0])} --tunnel-through-iap`].join('\n'))] : []),
    ],
    verify: [gcloud(rules.map((rule) => `gcloud compute firewall-rules describe ${rule} --format='value(sourceRanges.list())'`).join('\n'))],
    links: remote.length ? [DOCS.firewall, DOCS.iap] : [DOCS.firewall],
  };
}

export const exposureGuide: GuideBuilder = (_subject, { params, evidence }) => {
  const raised = records(evidence.raised).flatMap((item) => records([item.params]));
  const found = (raised.length ? raised : [params]).map((item): OpenRule => ({ cloud: cloudIn(item.cloud), account: textOf(item.account), name: textOf(item.name), rule: textOf(item.rule), reference: textOf(item.reference), remote: portList(item.ports).filter((port) => REMOTE_PORTS.has(port)) }));
  const parts = CLOUD_IDS.flatMap((cloud) => {
    const rules = found.filter((item) => item.cloud === cloud);
    if (!rules.length) return [];
    if (cloud === 'gcp') return [googleDoors(rules)];
    const ways = DOOR_WAYS[cloud];
    const remote = rules.some((item) => item.remote.length);
    return [{ change: [cloudShell(cloud, ways.close(rules)), ...(remote ? [cloudShell(cloud, ways.reach)] : [])], verify: [cloudShell(cloud, ways.verify(rules))], links: remote ? [...ways.links, ways.tunnel] : ways.links }];
  });
  return { change: parts.flatMap((part) => part.change ?? []), verify: parts.flatMap((part) => part.verify ?? []), care: 'firewall', links: parts.flatMap((part) => part.links ?? []) };
};

export const hostPortsGuide: GuideBuilder = (subject, { params, evidence }) => {
  const host = textOf(params.host) || 'YOUR_SERVER';
  const found = records(evidence.hosts).flatMap((item) => (Array.isArray(item.open) ? item.open.filter((port): port is number => typeof port === 'number') : []));
  const ports = [...new Set(found.length ? found : [Number(params.port) || 0])].filter((port) => port > 0).slice(0, 8);
  const { host: runs } = subject;
  const tunnel = shell(ports.slice(0, 3).map((port) => `ssh -N -L ${port}:127.0.0.1:${port} YOUR_USER@${quoted(host)}`).join('\n'), 'client');
  const probe = shell(ports.map((port) => `nc -vz -w 5 ${quoted(host)} ${port}`).join('\n'), 'client');
  const cloud = cloudPorts(subject, ports);
  if (cloud) return { change: [...(cloud.change ?? []), ...(cloud.machine ? [tunnel] : [])], verify: [...cloud.verify, probe], care: ['firewall', 'watched'], links: cloud.links };
  const project = runs.type === 'gce' ? `--project=${quoted(runs.project || 'YOUR_PROJECT')}` : '--project=YOUR_PROJECT';
  const onDocker = runs.type === 'docker' && !runs.unit;
  const own = onDocker ? Number(portOf(subject.address)) : 0;
  const block = (name: string, list: readonly number[]) => `  ${name}:\n    ports:\n${list.map((port) => `      - "127.0.0.1:${port}:${port}"`).join('\n')}`;
  const others = ports.filter((port) => port !== own);
  const published = `services:\n${[...(ports.includes(own) ? [block(serviceName(subject), [own])] : []), ...(others.length ? [block('YOUR_SERVICE', others)] : [])].join('\n')}`;
  return {
    change: [
      ...(runs.type === 'gce'
        ? [gcloud(`gcloud compute firewall-rules list ${project} --filter='direction=INGRESS AND sourceRanges:0.0.0.0/0' --format='table(name,allowed[].map().firewall_rule().list(),targetTags.list())'\ngcloud compute firewall-rules update YOUR_RULE ${project} --source-ranges=YOUR_ADDRESS/32`)]
        : onDocker
          ? [code('compose', 'yaml', published)]
          : options([shell(ports.map((port) => `sudo ufw allow from YOUR_ADDRESS to any port ${port} proto tcp\nsudo ufw deny ${port}/tcp`).join('\n'), 'server'), code('compose', 'yaml', published)])),
      tunnel,
    ],
    apply: onDocker ? [shell('docker compose up -d')] : [],
    verify: [probe],
    care: ['firewall', 'watched'],
    links: [runs.type === 'gce' ? DOCS.firewall : { name: 'Docker: packet filtering and firewalls', url: 'https://docs.docker.com/engine/network/packet-filtering-firewalls/' }],
  };
};

const SENDERS = 'include:YOUR_MAIL_SERVICE';

interface PackageManager {
  files: RegExp;
  update: (name: string, version: string) => string;
}

const MANAGERS = {
  npm: { files: /^(package(-lock)?\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml)$/i, update: (name, version) => `npm install ${quoted(`${name}@${version}`)}` },
  pip: { files: /^(requirements.*\.txt|pipfile(\.lock)?|poetry\.lock|uv\.lock|pyproject\.toml|setup\.py)$/i, update: (name, version) => `python3 -m pip install --upgrade ${quoted(`${name}>=${version}`)}` },
  gomod: { files: /^go\.(mod|sum)$/i, update: (name, version) => `go get ${quoted(`${name}@v${version.replace(/^v/, '')}`)} && go mod tidy` },
  maven: { files: /^pom\.xml$/i, update: (name, version) => `mvn versions:use-dep-version ${quoted(`-Dincludes=${name}`)} ${quoted(`-DdepVersion=${version}`)} -DforceVersion=true` },
  gradle: { files: /(\.gradle(\.kts)?|gradle\.lockfile|libs\.versions\.toml)$/i, update: (name) => `./gradlew dependencyInsight --dependency ${quoted(name)}` },
  bundler: { files: /^gemfile(\.lock)?$/i, update: (name) => `bundle update --conservative ${quoted(name)}` },
  composer: { files: /^composer\.(json|lock)$/i, update: (name, version) => `composer require ${quoted(`${name}:^${version}`)}` },
  cargo: { files: /^cargo\.(toml|lock)$/i, update: (name, version) => `cargo update --package ${quoted(name)} --precise ${quoted(version)}` },
  nuget: { files: /(\.(cs|fs|vb)proj|packages\.(lock\.json|config))$/i, update: (name, version) => `dotnet add package ${quoted(name)} --version ${quoted(version)}` },
} as const satisfies Record<string, PackageManager>;

type Manager = keyof typeof MANAGERS;

function managerOf(place: string): Manager {
  const file = place.split('/').at(-1) ?? '';
  return (Object.keys(MANAGERS) as Manager[]).find((manager) => MANAGERS[manager].files.test(file)) ?? 'npm';
}

export const projectGuides: Record<string, GuideBuilder> = {
  'security.dns.takeover': (_subject, { params, evidence }) => {
    const names = records(evidence.names).map((item) => named(textOf(item.host), 'host', '')).filter(Boolean).slice(0, 8);
    const list = names.length ? names : [named(textOf(params.host), 'host', 'YOUR_NAME')];
    return {
      change: [code('dns', 'dns', list.map((name) => `${name}.  CNAME  (delete)`).join('\n')), gcloud(list.map((name) => `gcloud dns record-sets delete ${quoted(`${name}.`)} --type=CNAME --zone=YOUR_ZONE_NAME`).join('\n'))],
      verify: [shell(list.map((name) => `dig +short CNAME ${quoted(name)}`).join('\n'))],
      care: 'dnsDelay',
      links: [DOCS.takeover],
    };
  },
  'security.dns.caa': (_subject, { params, evidence }) => {
    const domains = words(evidence.domains).filter((domain) => named(domain, 'host', '')).slice(0, 8);
    const list = domains.length ? domains : [named(textOf(params.domain), 'host', 'YOUR_DOMAIN')];
    return {
      change: [code('dns', 'dns', list.flatMap((domain) => [`${domain}.  CAA  0 issue "letsencrypt.org"`, `${domain}.  CAA  0 iodef "mailto:YOUR_MAILBOX"`]).join('\n'))],
      verify: [shell(list.map((domain) => `dig +short CAA ${quoted(domain)}`).join('\n'))],
      care: 'caa',
      links: [DOCS.caa],
    };
  },
  'security.mail.spoofing': (_subject, { params, evidence }) => {
    const domains = records(evidence.domains).slice(0, 8).map((item) => ({ domain: named(textOf(item.domain), 'host', 'YOUR_DOMAIN'), what: words(item.what) }));
    const list = domains.length ? domains : [{ domain: named(textOf(params.domain), 'host', 'YOUR_DOMAIN'), what: ['spfMissing', 'dmarcMissing'] }];
    const lines = list.flatMap(({ domain, what }) => [
      ...(what.some((item) => item.startsWith('spf')) ? [`${domain}.  TXT  "v=spf1 ${SENDERS} -all"`] : []),
      ...(what.includes('dmarcMissing') ? [`_dmarc.${domain}.  TXT  "v=DMARC1; p=none; rua=mailto:YOUR_MAILBOX"`] : []),
      ...(what.includes('dmarcWatching') ? [`_dmarc.${domain}.  TXT  "v=DMARC1; p=quarantine; rua=mailto:YOUR_MAILBOX"`] : []),
    ]);
    return {
      change: [code('dns', 'dns', lines.join('\n'))],
      verify: [shell(list.map(({ domain }) => `dig +short TXT ${quoted(domain)}\ndig +short TXT ${quoted(`_dmarc.${domain}`)}`).join('\n'))],
      care: 'mail',
      links: [DOCS.spf, DOCS.dmarc],
    };
  },
  'security.pipeline.rights': () => ({
    change: [code('workflow', 'yaml', 'permissions:\n  contents: read\n\njobs:\n  YOUR_JOB:\n    permissions:\n      contents: read\n      packages: write')],
    verify: [shell('gh api repos/YOUR_ORGANIZATION/YOUR_REPOSITORY/actions/permissions/workflow', 'github')],
    care: 'pipeline',
    links: [DOCS.token, DOCS.secureUse],
  }),
  'security.pipeline.untrusted': (_subject, { params, evidence }) => {
    const what = textOf(records(evidence.places)[0]?.what) || textOf(params.what);
    const expression = /\$\{\{[^}]+\}\}/.exec(what)?.[0] ?? '${{ github.event.pull_request.title }}';
    const name = /head_ref|head\.ref|head_branch/.test(expression) ? 'BRANCH' : /body/.test(expression) ? 'BODY' : /message/.test(expression) ? 'MESSAGE' : 'TITLE';
    return {
      change: [code('workflow', 'yaml', `steps:\n  - name: Use the text safely\n    env:\n      ${name}: ${expression}\n    run: printf '%s\\n' "$${name}"`), code('workflow', 'yaml', 'on:\n  pull_request:\n    branches: [YOUR_BRANCH]')],
      verify: [shell("grep -rnE 'pull_request_target|workflow_run|github\\.event\\.' .github/workflows")],
      care: 'breach',
      links: [DOCS.secureUse],
    };
  },
  'security.pipeline.actions': (_subject, { evidence }) => {
    const places = records(evidence.places).map((item) => textOf(item.what)).filter((what) => /^[\w.-]+\/[\w./-]+@\S+$/.test(what));
    const actions = [...new Set(places)].slice(0, 8).map((what) => ({ what, repository: what.split('@')[0].split('/').slice(0, 2).join('/'), action: what.split('@')[0], ref: what.split('@')[1] }));
    if (!actions.length) return { change: [code('workflow', 'yaml', 'include:\n  - project: YOUR_GROUP/YOUR_PROJECT\n    ref: YOUR_COMMIT\n    file: /YOUR_FILE.yml')], care: 'pipeline', links: [DOCS.gitlabCi] };
    return {
      change: [
        shell(actions.map(({ repository, ref }) => `gh api repos/${repository}/commits/${quoted(ref)} --jq .sha`).join('\n'), 'value'),
        code('workflow', 'yaml', `steps:\n${actions.map(({ action, ref }) => `  - uses: ${action}@YOUR_COMMIT # ${ref}`).join('\n')}`),
        code('dependabot', 'yaml', 'version: 2\nupdates:\n  - package-ecosystem: github-actions\n    directory: /\n    schedule:\n      interval: weekly'),
      ],
      verify: [shell("grep -rnE 'uses: .+@' .github/workflows | grep -vE '@[0-9a-f]{40}'")],
      care: 'pipeline',
      links: [DOCS.secureUse, DOCS.dependabotActions],
    };
  },
  'security.repository.branch': (_subject, { params, evidence }) => {
    const first = records(evidence.repositories)[0];
    const repository = named(textOf(first?.repository), 'repository', 'YOUR_ORGANIZATION/YOUR_REPOSITORY');
    const branch = textOf(first?.branch) || textOf(params.branch) || 'main';
    const rules = { required_status_checks: { strict: true, contexts: [] }, enforce_admins: true, required_pull_request_reviews: { required_approving_review_count: 1 }, restrictions: null, allow_force_pushes: false, allow_deletions: false };
    return {
      change: options([
        shell(`gh api --method PUT repos/${repository}/branches/${quoted(encodeURIComponent(branch))}/protection --input - <<'JSON'\n${JSON.stringify(rules, null, 2)}\nJSON`, 'github'),
        shell(`glab api --method POST projects/YOUR_PROJECT_ID/protected_branches --field name=${quoted(branch)} --field push_access_level=0 --field merge_access_level=40`, 'gitlab'),
      ]),
      verify: [shell(`gh api repos/${repository}/branches/${quoted(encodeURIComponent(branch))} --jq .protected`, 'github')],
      care: 'branch',
      links: [DOCS.branch, DOCS.gitlabBranch],
    };
  },
  'security.repository.alerts': (_subject, { evidence }) => {
    const alerts = records(evidence.alerts);
    const repository = named(textOf(alerts[0]?.repository), 'repository', 'YOUR_ORGANIZATION/YOUR_REPOSITORY');
    const found = alerts.filter((item) => item.kind === 'dependency').map((item) => ({ manager: managerOf(textOf(item.place)), name: textOf(item.name), fixed: textOf(item.fixed) }));
    const managers = [...new Set(found.map((item) => item.manager))];
    const lines = [...new Set(found.filter((item) => item.fixed && item.name).map((item) => MANAGERS[item.manager].update(item.name, item.fixed)))].slice(0, 10);
    return {
      change: [
        ...(lines.length ? [shell(lines.join('\n'), 'package')] : []),
        code('dependabot', 'yaml', `version: 2\nupdates:\n${(managers.length ? managers : (['npm'] as const)).map((manager) => `  - package-ecosystem: ${manager}\n    directory: /\n    schedule:\n      interval: weekly`).join('\n')}`),
      ],
      verify: [shell(`gh api ${quoted(`repos/${repository}/dependabot/alerts?state=open`)} --jq '.[].security_advisory.summary'`, 'github')],
      care: alerts.some((item) => item.kind === 'secret') ? 'leak' : 'upgrade',
      links: [DOCS.dependabotActions, DOCS.secretScanning],
    };
  },
  'security.backup.missing': () => ({ care: 'backup', links: [DOCS.backups] }),
  'security.backup.plain': () => ({ care: 'backup', links: [DOCS.backups] }),
  'security.expiry': () => ({ care: 'rotate', links: [DOCS.accountKeys] }),
  'security.rotation': () => ({ care: 'rotate', links: [DOCS.accountKeys] }),
  'security.personalCredential': (subject) => {
    const account = accountId(subject.name || 'wizmoni', 'reader');
    return {
      change: [gcloud(`gcloud iam service-accounts create ${account} --project=YOUR_PROJECT\ngcloud projects add-iam-policy-binding YOUR_PROJECT --member=serviceAccount:${account}@YOUR_PROJECT.iam.gserviceaccount.com --role=roles/monitoring.viewer\ngcloud iam service-accounts keys create key.json --iam-account=${account}@YOUR_PROJECT.iam.gserviceaccount.com`)],
      care: 'rotate',
      links: [DOCS.accountKeys, CLOUD_LINKS.gcpIam],
    };
  },
};
