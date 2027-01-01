import { describe, expect, it } from 'vitest';
import { isRepairId } from '@/core/cloudsec/repairs';
import type { EcsTaskDefinition } from '@/core/aws/ecs';
import { SECURITY_CHECKS } from '@/core/security/checks';
import type { Guide, GuideCode, GuideFacts } from '@/core/security/guides';
import { guideFor } from '@/core/security/guides';
import type { RuntimeFacts } from '@/core/security/runtime';
import { managedFacts, runtimeOutcomes } from '@/core/security/runtime';
import { ecsFacts } from '@/core/security/runtime-clouds';
import { SECURITY_SAMPLES, sampleSubjects } from './helpers/security-samples';

const subjects = sampleSubjects();
const everyCode = (guide: Guide): GuideCode[] => [...guide.change, ...guide.apply, ...guide.verify];
const texts = (codes: readonly GuideCode[]) => codes.map((item) => item.code).join('\n');
const guide = (check: string, name: string, evidence: Record<string, unknown> = {}) => guideFor(check, subjects[name], { params: SECURITY_SAMPLES[check]?.params ?? {}, evidence: { ...SECURITY_SAMPLES[check]?.evidence, ...evidence } })!;

const task = { networkMode: 'host', pidMode: 'host', ipcMode: 'host', requiresCompatibilities: ['EC2'], volumes: [{ name: 'root', host: { sourcePath: '/' } }], containerDefinitions: [{ name: 'api', image: 'acme/orders', user: 'root', privileged: true, environment: [{ name: 'API_TOKEN', value: 'plain' }], portMappings: [{ containerPort: 5432, hostPort: 5432 }] }] } as EcsTaskDefinition;
const FACTS: Record<string, readonly RuntimeFacts[]> = {
  run: [managedFacts('cloud_run', 'api', 'acme/orders', [{ name: 'API_TOKEN', value: 'plain' }])],
  ecs: [...ecsFacts(task), ...ecsFacts({ ...task, networkMode: 'bridge' })],
  lambda: [managedFacts('aws_lambda', 'api', 'acme/orders', [{ name: 'API_TOKEN', value: 'plain' }])],
  app: [managedFacts('azure_container_app', 'api', 'acme/orders', [{ name: 'API_TOKEN', value: 'plain' }])],
  site: [managedFacts('azure_app_service', 'api', 'acme/orders', [{ name: 'API_TOKEN', value: 'plain' }])],
};
FACTS.task = FACTS.ecs;
FACTS.pool = FACTS.run;
FACTS.job = FACTS.run;
FACTS.azurejob = FACTS.app;

const OWN_TOOL: Record<string, string> = { run: 'gcloud', pool: 'gcloud', job: 'gcloud', 'cloud sql': 'gcloud', memorystore: 'gcloud', ecs: 'awsCli', task: 'awsCli', lambda: 'awsCli', rds: 'awsCli', elasticache: 'awsCli', ec2: 'awsCli', app: 'azureCli', site: 'azureCli', azurejob: 'azureCli', flexible: 'azureCli', azure: 'azureCli', vm: 'azureCli' };
const placeOf = (name: string): string => Object.keys(OWN_TOOL).find((place) => name === place || name.endsWith(` ${place}`)) ?? '';
const FOREIGN = /\b(ufw|systemctl|apt-get|kubectl|iptables)\b|docker (compose|exec|run|restart)|DOCKER-USER/;

describe('lines for containers of the clouds', () => {
  it('are lines for that cloud wherever a check can find something', () => {
    const wrong: string[] = [];
    let seen = 0;
    for (const [name, subject] of Object.entries(subjects)) {
      const place = placeOf(name);
      if (subject.kind !== 'worker' || !FACTS[place]) continue;
      for (const { key, params, evidence } of runtimeOutcomes('worker', FACTS[place]).filter((item) => item.state === 'fail')) {
        const made = guideFor(key, subject, { params, evidence })!;
        seen += 1;
        if (![...made.change, ...made.apply].some((item) => item.place === OWN_TOOL[place])) wrong.push(`${key} | ${name}: no ${OWN_TOOL[place]}`);
        for (const item of everyCode(made)) if (FOREIGN.test(item.code) || ['compose', 'patch', 'server'].includes(item.place)) wrong.push(`${key} | ${name}: ${item.place} ${item.code.split('\n')[0]}`);
      }
    }
    expect(seen).toBeGreaterThan(20);
    expect(wrong).toEqual([]);
  });

  it('move plain values into the secret store of that cloud and leave the names alone', () => {
    const names = ['DATABASE_PASSWORD', 'STRIPE_KEY'];
    const ecs = guide('security.container.env', 'worker ecs', { names });
    expect(texts(ecs.change)).toContain('aws secretsmanager create-secret --region eu-central-1');
    expect(texts(ecs.change)).toMatch(/jq .*"DATABASE_PASSWORD", "STRIPE_KEY"/);
    expect(texts(ecs.apply)).toContain('aws ecs update-service --region eu-central-1 --cluster shop --service orders');
    expect(texts(guide('security.container.env', 'worker app', { names }).change)).toContain('az containerapp secret set --name orders');
    expect(texts(guide('security.container.env', 'worker azurejob', { names }).change)).toContain('az containerapp job secret set');
    expect(texts(guide('security.container.env', 'worker site', { names }).apply)).toMatch(/--name orders --resource-group shop .*--slot staging .*'STRIPE_KEY=@Microsoft\.KeyVault\(VaultName=YOUR_VAULT;SecretName=stripe-key\)'/);
    expect(texts(guide('security.container.env', 'worker lambda', { names }).change)).toContain('GetSecretValueCommand');
  });

  it('ask the registry for the digest that runs', () => {
    const images = (image: string) => ({ images: [image] });
    expect(texts(guide('security.container.image', 'worker ecs', images('111122223333.dkr.ecr.eu-central-1.amazonaws.com/orders:latest')).change)).toContain('aws ecr describe-images --region eu-central-1 --repository-name orders --image-ids imageTag=latest');
    expect(texts(guide('security.container.image', 'worker app', images('acme.azurecr.io/orders:latest')).change)).toContain('az acr repository show --name acme --image orders:latest');
    expect(texts(guide('security.container.image', 'worker lambda', images('111122223333.dkr.ecr.eu-central-1.amazonaws.com/orders:latest')).apply)).toContain('aws lambda update-function-code');
  });

  it('take wide rights away and close the door by the means of each platform', () => {
    const identity = (name: string, roles: string[]) => texts(guide('security.run.identity', name, { account: 'orders-task', roles, principal: '99999999-2222-4333-8444-555555555555' }).apply);
    for (const name of ['worker ecs', 'worker lambda', 'postgres ec2']) expect(identity(name, ['AdministratorAccess'])).toBe('aws iam detach-role-policy --role-name orders-task --policy-arn arn:aws:iam::aws:policy/AdministratorAccess');
    expect(identity('worker app', ['Owner'])).toBe('az role assignment delete --assignee 99999999-2222-4333-8444-555555555555 --role Owner --scope /subscriptions/11111111-2222-4333-8444-555555555555');
    const open = (name: string) => texts(guide('security.run.public', name).change);
    expect([open('worker lambda'), open('worker app'), open('worker site')].map((text) => /aws lambda update-function-url-config .*AWS_IAM|az containerapp ingress|az webapp config access-restriction/.test(text))).toEqual([true, true, true]);
  });
});

describe('lines for machines and data services of the clouds', () => {
  it('fix only what is wrong with the machine', () => {
    const settings = (name: string, evidence: Record<string, unknown>) => texts([...guide('security.instance.settings', name, evidence).change, ...guide('security.instance.settings', name, evidence).apply]);
    const aws = settings('postgres ec2', { cloud: 'aws', id: 'i-0123456789abcdef0', oldMetadata: true, name: 'db', outside: [] });
    expect(aws).toContain('aws ec2 modify-instance-metadata-options --region eu-central-1 --instance-id i-0123456789abcdef0 --http-tokens required');
    expect(aws).not.toContain('gcloud');
    const azure = settings('postgres vm', { cloud: 'azure', id: '/vm', passwords: true, secureBoot: false, name: 'db', outside: ['203.0.113.9'] });
    expect(azure).toMatch(/PasswordAuthentication no/);
    expect(azure).toMatch(/az vm update .*--security-type TrustedLaunch/);
    expect(azure).toContain('az network nic ip-config update');
  });

  it('use the console tools of the service, because nobody can sign in to its server', () => {
    const unread = ['security.postgres.trust', 'security.postgres.anywhere'];
    const managed = ['postgres cloud sql', 'postgres rds', 'postgres flexible', 'redis elasticache', 'redis azure', 'memorystore'];
    const wrong = managed.flatMap((name) => SECURITY_CHECKS.filter((check) => check.kinds !== 'project' && check.kinds.includes(subjects[name].kind!) && !/^security\.(container|kubernetes|run|instance|version)\./.test(check.key) && !unread.includes(check.key)).flatMap((check) => everyCode(guide(check.key, name)).filter((item) => FOREIGN.test(item.code) || ['compose', 'patch', 'server', 'hba'].includes(item.place)).map((item) => `${check.key} | ${name}: ${item.place} ${item.code.split('\n')[0]}`)));
    expect(wrong).toEqual([]);
    expect(texts(guide('security.postgres.logging', 'postgres rds').change)).toContain('aws rds modify-db-parameter-group');
    expect(texts(guide('security.postgres.logging', 'postgres flexible').change)).toContain('az postgres flexible-server parameter set');
    expect(texts(guide('security.postgres.logging', 'postgres cloud sql').change)).toContain('gcloud sql instances patch');
    expect(texts(guide('security.redis.no_password', 'redis elasticache').change)).toContain('--auth-token');
    expect(texts(guide('security.certificate', 'postgres rds').change)).toContain('--ca-certificate-identifier');
    expect(texts(guide('security.certificate', 'postgres rds').change)).not.toContain('certbot');
  });

  it('bring an engine to a version the way each service does it', () => {
    const change = (name: string, evidence: Record<string, unknown>, check = 'security.version.unsupported') => {
      const made = guide(check, name, evidence);
      return { text: texts([...made.change, ...made.apply]), care: made.care, places: made.change.map((item) => item.place) };
    };
    const major = { product: 'postgres', newest: '18.1', line: '13' };
    const small = { product: 'postgres', fixed: '16.9', version: '16.2' };
    expect(change('postgres rds', major)).toMatchObject({ care: ['majorUpgrade'], text: expect.stringContaining('--allow-major-version-upgrade') });
    expect(change('postgres rds', small, 'security.version.vulnerable').text).not.toContain('--allow-major-version-upgrade');
    expect(change('postgres cloud sql', major).text).toContain('--database-version=POSTGRES_18');
    expect(change('postgres cloud sql', small, 'security.version.vulnerable').text).toContain('--maintenance-version=');
    expect(change('postgres flexible', major).text).toContain('upgrade --name orders --resource-group shop --subscription 11111111-2222-4333-8444-555555555555 --version 18');
    expect(change('postgres ecs', small, 'security.version.vulnerable').text).toContain('test("(^|/)postgres([:@]|$)")');
    expect(change('postgres ecs', major).text).not.toContain('register-task-definition');
    const inside = change('webapp auto app', { product: 'nginx', latest: '1.29.4', version: '1.27.0' }, 'security.version.behind');
    expect(inside.places).toEqual(['dockerfile', 'server', 'compose']);
    expect(inside.text).toContain('FROM nginx:1.29.4');
  });

  it('refuse an attacker at the firewall of the network', () => {
    const block = (name: string) => texts(guide('security.attack.login', name).change);
    expect(block('postgres ec2')).toContain('aws ec2 create-network-acl-entry');
    expect(block('postgres vm')).toContain('az network nsg rule create');
    expect(block('postgres ec2') + block('postgres vm')).not.toMatch(FOREIGN);
    expect(texts(guide('security.host.ports', 'postgres ec2').change)).toContain('aws ec2 revoke-security-group-ingress');
    expect(texts(guide('security.host.ports', 'postgres ec2').change)).toContain('ssh -N -L');
    expect(texts(guide('security.host.ports', 'postgres rds').change)).toContain('--no-publicly-accessible');
    expect(texts(guide('security.host.ports', 'postgres rds').change)).not.toContain('ssh -N -L');
  });
});

describe('names from outside in lines for the clouds', () => {
  const HOSTILE = ["x'; touch /tmp/marker #", '$(touch /tmp/marker)', '`marker`', '"; touch /tmp/marker; "', 'a\ntouch /tmp/marker', "marker')\"'"];
  const poisoned = (value: unknown, text: string): unknown => {
    if (typeof value === 'string') return isRepairId(value) ? value : text;
    if (Array.isArray(value)) return value.map((item) => poisoned(item, text));
    return value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, poisoned(item, text)])) : value;
  };
  const outsideQuotes = (script: string) => script.replace(/<<'JSON'\n[\s\S]*?\nJSON/g, '').replace(/'(?:[^']|'\\'')*'/g, "''").replace(/[\w./-]*(?:%[0-9A-F]{2}[\w./-]*)+/g, '');
  const cloud = Object.entries(subjects).filter(([name]) => placeOf(name) && !/webapp|api /.test(name));

  it.each(HOSTILE)('never become commands: %j', (text) => {
    expect(cloud.length).toBeGreaterThan(30);
    const loose: string[] = [];
    for (const check of SECURITY_CHECKS) {
      const facts = poisoned(SECURITY_SAMPLES[check.key], text) as Partial<GuideFacts>;
      for (const [name, subject] of cloud) {
        if (check.kinds === 'project' || !check.kinds.includes(subject.kind!)) continue;
        for (const item of everyCode(guideFor(check.key, subject, facts)!)) if (item.lang === 'bash' && /marker/.test(outsideQuotes(item.code))) loose.push(`${check.key} | ${name}\n${item.code}`);
      }
    }
    expect([...new Set(loose)].slice(0, 5)).toEqual([]);
  });
});
