import type { HostType } from '../../hosts/target';
import type { VersionProduct } from '../versions';
import { VERSION_PRODUCTS } from '../versions';
import { cloudVersion } from './clouds';
import type { GuideBuilder, GuideCode, GuideLink, GuideSubject } from './model';
import { code, hostName, options, quoted, shell, textOf } from './model';
import { compose, containerName, kubectl, serviceName } from './places';

const IMAGE: Partial<Record<VersionProduct, string>> = {
  postgres: 'postgres',
  redis: 'redis',
  valkey: 'valkey/valkey',
  clickhouse: 'clickhouse/clickhouse-server',
  nats: 'nats',
  nginx: 'nginx',
  traefik: 'traefik',
  haproxy: 'haproxy',
  envoy: 'envoyproxy/envoy',
  apache: 'httpd',
  caddy: 'caddy',
  keycloak: 'quay.io/keycloak/keycloak',
  zitadel: 'ghcr.io/zitadel/zitadel',
};

const TAG_V: ReadonlySet<VersionProduct> = new Set(['traefik', 'envoy', 'zitadel']);

const PACKAGE: Partial<Record<VersionProduct, string>> = { postgres: 'postgresql', redis: 'redis-server', valkey: 'valkey-server', clickhouse: 'clickhouse-server', nginx: 'nginx', haproxy: 'haproxy', apache: 'apache2', caddy: 'caddy', envoy: 'envoy' };

const ASK: Partial<Record<VersionProduct, string>> = { redis: 'redis-cli INFO server', valkey: 'valkey-cli INFO server', nats: 'nats-server --version', nginx: 'nginx -v', traefik: 'traefik version', haproxy: 'haproxy -v', envoy: 'envoy --version', apache: 'httpd -v', caddy: 'caddy version' };

const NOTES: Record<VersionProduct, GuideLink> = {
  postgres: { name: 'PostgreSQL: security', url: 'https://www.postgresql.org/support/security/' },
  redis: { name: 'Redis: releases', url: 'https://github.com/redis/redis/releases' },
  valkey: { name: 'Valkey: releases', url: 'https://github.com/valkey-io/valkey/releases' },
  clickhouse: { name: 'ClickHouse: security changelog', url: 'https://clickhouse.com/docs/resources/changelogs/security-changelog' },
  nats: { name: 'NATS: releases', url: 'https://github.com/nats-io/nats-server/releases' },
  nginx: { name: 'nginx: security advisories', url: 'https://nginx.org/en/security_advisories.html' },
  traefik: { name: 'Traefik: releases', url: 'https://github.com/traefik/traefik/releases' },
  haproxy: { name: 'HAProxy: versions', url: 'https://www.haproxy.org/' },
  envoy: { name: 'Envoy: releases', url: 'https://github.com/envoyproxy/envoy/releases' },
  apache: { name: 'Apache: security reports', url: 'https://httpd.apache.org/security/vulnerabilities_24.html' },
  caddy: { name: 'Caddy: releases', url: 'https://github.com/caddyserver/caddy/releases' },
  nextjs: { name: 'Next.js: upgrading', url: 'https://nextjs.org/docs/app/guides/upgrading' },
  nuxt: { name: 'Nuxt: upgrade guide', url: 'https://nuxt.com/docs/4.x/getting-started/upgrade' },
  keycloak: { name: 'Keycloak: upgrading', url: 'https://www.keycloak.org/docs/latest/upgrading/' },
  zitadel: { name: 'ZITADEL: releases', url: 'https://github.com/zitadel/zitadel/releases' },
};

const PG_UPGRADE: GuideLink = { name: 'PostgreSQL: upgrading a cluster', url: 'https://www.postgresql.org/docs/current/upgrading.html' };

const isProduct = (value: string): value is VersionProduct => (VERSION_PRODUCTS as readonly string[]).includes(value);

/** Whether the product is what the resource itself runs, and not something else that answered on its address. */
function runs(subject: GuideSubject, product: VersionProduct): boolean {
  switch (subject.kind) {
    case 'postgres':
    case 'clickhouse':
    case 'nats':
      return product === subject.kind;
    case 'redis':
      return product === 'redis' || product === 'valkey';
    case 'zitadel':
      return product === 'zitadel' || product === 'keycloak';
    case 'proxy':
      return product === (subject.engine === 'nginx_plus' ? 'nginx' : subject.engine);
    default:
      return false;
  }
}

const major = (version: string): number => Number(/^\d+/.exec(version)?.[0] ?? 0);

const pgData = (version: string): string => (major(version) >= 18 ? '/var/lib/postgresql' : '/var/lib/postgresql/data');

function postgresMajor(subject: GuideSubject, from: string, to: string): { change: GuideCode[]; apply: GuideCode[] } {
  const { host } = subject;
  if (host.type === 'docker' && !host.unit) {
    const container = containerName(subject);
    const volume = `postgres-${major(to)}`;
    return {
      change: [shell(`docker exec ${container} pg_dumpall --username=postgres > before-upgrade.sql`), compose(subject, `image: postgres:${to}\nvolumes:\n  - ${volume}:${pgData(to)}`, `volumes:\n  ${volume}:`)],
      apply: [shell(`docker compose up -d ${quoted(serviceName(subject))}\nuntil docker compose exec -T ${quoted(serviceName(subject))} pg_isready --username=postgres; do sleep 1; done\ndocker compose exec -T ${quoted(serviceName(subject))} psql --username=postgres < before-upgrade.sql`)],
    };
  }
  if (CONTAINED.has(host.type)) return { change: backup('postgres', null, serverOf(subject)), apply: [] };
  if (host.type === 'kubernetes') return { change: [shell(`${kubectl(subject)} exec ${host.workload}/${quoted(host.name || 'YOUR_WORKLOAD')} -- pg_dumpall --username=postgres > before-upgrade.sql`)], apply: [] };
  return { change: [shell(`sudo -u postgres pg_dumpall > before-upgrade.sql\nsudo apt-get update\nsudo apt-get install postgresql-${major(to)}\nsudo pg_dropcluster --stop ${major(to)} main\nsudo pg_upgradecluster ${from} main`, 'server')], apply: [] };
}

const CONTAINED: ReadonlySet<HostType> = new Set(['aws_ecs', 'azure_container_app']);
const IMAGES: ReadonlySet<HostType> = new Set(['docker', 'kubernetes', 'cloud_run_service', 'aws_ecs', 'aws_lambda', 'azure_container_app', 'azure_app_service']);

const serverOf = (subject: GuideSubject): string => ` --host=${quoted(hostName(`tcp://${subject.address}`) || 'YOUR_SERVER')}`;

function backup(product: VersionProduct, container: string | null, server: string): GuideCode[] {
  const inside = (command: string) => (container ? `docker exec ${container} ${command}` : command);
  if (product === 'postgres') return [shell(`${inside(`pg_dumpall${server} --username=postgres`)} > before-upgrade.sql`)];
  if (product === 'redis' || product === 'valkey') return [shell(inside(`${product}-cli${server.replace(' --host=', ' -h ')} BGSAVE`))];
  if (product === 'nats') return [shell('nats account backup before-upgrade')];
  return [];
}

/** The lines that bring a product to one version, for the way this resource runs. */
export const versionGuide =
  (check: 'unsupported' | 'behind' | 'vulnerable'): GuideBuilder =>
  (subject, { evidence }) => {
    const named = textOf(evidence.product);
    const care = check === 'unsupported' ? 'majorUpgrade' : 'upgrade';
    if (!isProduct(named)) return { care };
    const wanted = check === 'unsupported' ? textOf(evidence.newest) : check === 'behind' ? textOf(evidence.latest) : textOf(evidence.fixed);
    const version = /^v?\d[\w.-]*$/.test(wanted) ? wanted.replace(/^v/, '') : 'YOUR_VERSION';
    const links = [NOTES[named]];
    if (named === 'nextjs' || named === 'nuxt') return { change: [shell(`npm install ${named === 'nextjs' ? 'next' : 'nuxt'}@${version}\nnpm run build`, 'package')], care, links };
    const { host } = subject;
    const own = runs(subject, named);
    const line = textOf(evidence.line) || textOf(evidence.version);
    const newMajor = named === 'postgres' && version !== 'YOUR_VERSION' && major(version) !== major(line);
    const docker = own && host.type === 'docker' && !host.unit;
    const container = docker ? containerName(subject) : null;
    const tag = `${IMAGE[named]}:${TAG_V.has(named) && version !== 'YOUR_VERSION' ? 'v' : ''}${version}`;
    const contained = CONTAINED.has(host.type);
    const save = own ? backup(named, container, contained ? serverOf(subject) : '') : [];
    const ask = ASK[named];
    const verify = named === 'postgres' || named === 'clickhouse' ? [code(named === 'postgres' ? 'psql' : 'clickhouse', 'sql', 'SELECT version();')] : ask ? [shell(container ? `docker exec ${container} ${ask}` : ask)] : [];
    const cloud = own ? cloudVersion(subject, { version, image: tag, newMajor }) : null;
    if (cloud && !(contained && newMajor)) return { ...cloud, change: [...(contained ? save : []), ...(cloud.change ?? [])], verify, care: newMajor ? 'majorUpgrade' : care, links: [...(cloud.links ?? []), ...links] };
    if (own && newMajor) return { ...postgresMajor(subject, String(major(line)), version), verify, care: 'majorUpgrade', links: [PG_UPGRADE, ...links] };
    if (docker) return { change: [...save, compose(subject, `image: ${tag}`)], apply: [shell(`docker compose pull ${quoted(serviceName(subject))}\ndocker compose up -d ${quoted(serviceName(subject))}`)], verify, care, links };
    if (own && host.type === 'kubernetes') return { change: [...save, shell(`${kubectl(subject)} set image ${host.workload}/${quoted(host.name || 'YOUR_WORKLOAD')} ${quoted(host.container || host.name || 'YOUR_CONTAINER')}=${tag}`)], apply: [shell(`${kubectl(subject)} rollout status ${host.workload}/${quoted(host.name || 'YOUR_WORKLOAD')}`)], verify, care, links };
    const image = code('compose', 'yaml', `services:\n  YOUR_SERVICE:\n    image: ${tag}`);
    const system = PACKAGE[named] ? [shell(`sudo apt-get update\nsudo apt-get install --only-upgrade ${PACKAGE[named]}`, 'server')] : [];
    const base = !own && IMAGES.has(host.type) ? [code('dockerfile', 'dockerfile', `FROM ${tag}`)] : [];
    return { change: [...save, ...options([...base, ...system, image])], verify, care, links };
  };
