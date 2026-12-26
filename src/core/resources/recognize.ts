import type { ProxyEngine, ResourceKind, StackTemplate, WebFramework } from './kinds';

export interface Sighting {
  name: string;
  image?: string;
  type?: string;
  ports?: readonly number[];
  served?: boolean;
  env?: readonly string[];
}

export const RECOGNITION_REASONS = ['image', 'helper', 'name', 'settings', 'port', 'none'] as const;
export type RecognitionReason = (typeof RECOGNITION_REASONS)[number];

export interface Recognition {
  kind: ResourceKind;
  engine: ProxyEngine | null;
  framework: WebFramework | null;
  product: StackTemplate | null;
  label: string | null;
  helper: boolean;
  sure: boolean;
  reason: RecognitionReason;
  clue: string;
}

type Found = Partial<Pick<Recognition, 'engine' | 'framework' | 'product' | 'label'>> & { kind: ResourceKind };

const image = (names: string) => new RegExp(`(?:^|/)(?:${names})(?:[:@]|$)`, 'i');

const IMAGES: readonly [RegExp, Found][] = [
  [image('postgres|postgresql[\\w-]*|postgis|pgvector|timescaledb[\\w-]*|supabase-postgres|percona-(?:distribution-)?postgresql[\\w-]*|spilo[\\w-]*'), { kind: 'postgres' }],
  [image('redis|redis-stack[\\w-]*|redis-cluster|valkey[\\w-]*|keydb|dragonfly'), { kind: 'redis' }],
  [image('clickhouse[\\w-]*'), { kind: 'clickhouse' }],
  [image('nats|nats-server|nats-streaming'), { kind: 'nats' }],
  [image('zitadel-login'), { kind: 'webapp', framework: 'nextjs', label: 'ZITADEL Login', product: 'zitadel' }],
  [image('zitadel'), { kind: 'zitadel', product: 'zitadel' }],
  [image('keycloak[\\w-]*'), { kind: 'api', label: 'Keycloak', product: 'keycloak' }],
  [image('nginx-plus[\\w-]*'), { kind: 'proxy', engine: 'nginx_plus' }],
  [image('nginx|nginx-unprivileged|openresty|nginx-proxy|nginx-proxy-manager|swag|docker-nginx[\\w-]*|(?:ingress-)?nginx-(?:ingress-)?controller|nginx-ingress'), { kind: 'proxy', engine: 'nginx' }],
  [image('traefik'), { kind: 'proxy', engine: 'traefik' }],
  [image('caddy|caddy-docker-proxy'), { kind: 'proxy', engine: 'caddy' }],
  [image('haproxy[\\w-]*'), { kind: 'proxy', engine: 'haproxy' }],
  [image('envoy|envoy-(?:distroless|alpine|contrib)[\\w-]*'), { kind: 'proxy', engine: 'envoy' }],
  [image('httpd|apache2?'), { kind: 'proxy', engine: 'apache' }],
  [image('kong[\\w-]*|apisix|varnish|squid|tyk-gateway|krakend[\\w-]*'), { kind: 'proxy', engine: 'other' }],
  [image('mysql|mysql-server|mariadb[\\w-]*|percona(?:-server)?'), { kind: 'worker', label: 'MySQL' }],
  [image('mongo|mongodb[\\w-]*'), { kind: 'worker', label: 'MongoDB' }],
  [image('rabbitmq'), { kind: 'worker', label: 'RabbitMQ' }],
  [image('kafka|cp-kafka|redpanda|zookeeper|cp-zookeeper'), { kind: 'worker', label: 'Kafka' }],
  [image('memcached'), { kind: 'worker', label: 'Memcached' }],
  [image('elasticsearch|opensearch'), { kind: 'api', label: 'Elasticsearch' }],
  [image('minio'), { kind: 'api', label: 'MinIO' }],
  [image('vault'), { kind: 'api', label: 'Vault' }],
  [image('prometheus'), { kind: 'api', label: 'Prometheus' }],
  [image('grafana[\\w-]*'), { kind: 'webapp', label: 'Grafana', framework: 'other' }],
  [image('metabase'), { kind: 'webapp', label: 'Metabase', framework: 'other' }],
  [image('pgadmin4|adminer|phpmyadmin|redisinsight|kibana|opensearch-dashboards|portainer[\\w-]*'), { kind: 'webapp', framework: 'other' }],
];

const HELPER_IMAGE = image('curl|curlimages|busybox|nats-box|natscli|watchtower|autoheal|certbot[\\w-]*|[\\w-]*-exporter|cadvisor|promtail|fluent-bit|fluentd|vector|filebeat|cloudflared|dumb-init|pause|wait-for-it|docker-socket-proxy|ofelia|logrotate');
const HELPER_NAME = /(?:^|[-_.])(?:health-?checks?|healthcheck\w*|healthz|heartbeats?|watchdog|probe|exporter|init|setup|bootstrap|seed(?:er)?|migrat(?:e|or|ions?)|certbot|autoheal|watchtower|wait-for|cadvisor|promtail|fluent-?bit|logrotate)(?:[-_.]\d+)?(?:$|[-_.])/i;

const CERTIFICATE_HELPER = /(?:^|[-_.])acme(?:[-_.](?:sh|companion|client))?$/i;

const WORKER_WORDS = new Set(['worker', 'workers', 'consumer', 'consumers', 'subscriber', 'listener', 'queue', 'job', 'jobs', 'sync', 'syncer', 'synchronizer', 'synchronization', 'scheduler', 'schedule', 'cron', 'cronjob', 'reconciler', 'reconciliation', 'reconcile', 'processor', 'processing', 'sidekiq', 'celery', 'beat', 'batch', 'batcher', 'daemon', 'agent', 'indexer', 'importer', 'mailer', 'notifier', 'sender', 'runner', 'poller', 'etl', 'pipeline', 'archiver', 'cleaner', 'publisher', 'relay', 'backup', 'backups', 'pgbackrest']);
const WEB_WORDS = new Set(['web', 'webapp', 'website', 'site', 'www', 'panel', 'frontend', 'front', 'fe', 'ui', 'dashboard', 'admin', 'backoffice', 'portal', 'landing', 'storefront', 'shop', 'docs', 'blog', 'console', 'spa', 'pwa', 'next', 'nextjs', 'react', 'vue', 'nuxt', 'angular', 'svelte', 'astro', 'remix']);
const API_WORDS = new Set(['api', 'apis', 'gateway', 'server', 'backend', 'service', 'services', 'svc', 'graphql', 'rest', 'grpc', 'bff', 'webhook', 'webhooks', 'core', 'auth', 'app']);
const VAGUE_WORDS = new Set(['core', 'auth', 'app', 'service', 'services', 'svc']);

const PRODUCT_NAMES: readonly [RegExp, Found][] = [
  [/(?:^|[-_.])zitadel[-_.]?login(?:[-_.]?\d+)?$/i, { kind: 'webapp', framework: 'nextjs', label: 'ZITADEL Login', product: 'zitadel' }],
  [/(?:^|[-_.])zitadel(?:[-_.](?:server|app|api|\d+))?$/i, { kind: 'zitadel', product: 'zitadel' }],
  [/(?:^|[-_.])keycloak(?:[-_.](?:server|app|\d+))?$/i, { kind: 'api', label: 'Keycloak', product: 'keycloak' }],
  [/(?:^|[-_.])(?:nginx|openresty)(?:[-_.](?:proxy|server|web|lb|edge|ingress|\d+))*$/i, { kind: 'proxy', engine: 'nginx' }],
  [/(?:^|[-_.])traefik(?:[-_.](?:proxy|ingress|\d+))*$/i, { kind: 'proxy', engine: 'traefik' }],
  [/(?:^|[-_.])caddy(?:[-_.](?:proxy|server|\d+))*$/i, { kind: 'proxy', engine: 'caddy' }],
  [/(?:^|[-_.])haproxy(?:[-_.](?:lb|\d+))*$/i, { kind: 'proxy', engine: 'haproxy' }],
  [/(?:^|[-_.])envoy(?:[-_.](?:proxy|\d+))*$/i, { kind: 'proxy', engine: 'envoy' }],
  [/(?:^|[-_.])(?:apache2?|httpd)(?:[-_.]\d+)*$/i, { kind: 'proxy', engine: 'apache' }],
  [/(?:^|[-_.])(?:reverse[-_.]?proxy|load[-_.]?balancer|ingress(?:[-_.]controller)?|proxy|lb)(?:[-_.]\d+)*$/i, { kind: 'proxy', engine: 'other' }],
];

const SETTINGS: readonly [RegExp, Found][] = [
  [/^ZITADEL_(?:MASTERKEY|EXTERNALDOMAIN|DATABASE_POSTGRES_HOST)$/, { kind: 'zitadel', product: 'zitadel' }],
  [/^(?:KC_HOSTNAME|KC_DB|KC_BOOTSTRAP_ADMIN_USERNAME|KEYCLOAK_ADMIN)$/, { kind: 'api', label: 'Keycloak', product: 'keycloak' }],
  [/^(?:NEXT_PUBLIC_\w+|NEXTAUTH_URL|NEXT_TELEMETRY_DISABLED|NEXT_RUNTIME)$/, { kind: 'webapp', framework: 'nextjs' }],
  [/^NUXT_\w+$/, { kind: 'webapp', framework: 'nuxt' }],
  [/^REACT_APP_\w+$/, { kind: 'webapp', framework: 'react' }],
  [/^(?:VITE_\w+|PUBLIC_VITE_\w+)$/, { kind: 'webapp' }],
  [/^GATSBY_\w+$/, { kind: 'webapp', framework: 'gatsby' }],
  [/^CELERY_BROKER_URL$/, { kind: 'worker' }],
];

const TYPES: Record<string, Found> = {
  postgres: { kind: 'postgres' },
  redis: { kind: 'redis' },
  clickhouse: { kind: 'clickhouse' },
  nats: { kind: 'nats' },
  zitadel: { kind: 'zitadel', product: 'zitadel' },
  webapp: { kind: 'webapp' },
  keycloak: { kind: 'api', label: 'Keycloak', product: 'keycloak' },
  nginx: { kind: 'proxy', engine: 'nginx' },
  traefik: { kind: 'proxy', engine: 'traefik' },
  caddy: { kind: 'proxy', engine: 'caddy' },
  haproxy: { kind: 'proxy', engine: 'haproxy' },
  envoy: { kind: 'proxy', engine: 'envoy' },
  apache: { kind: 'proxy', engine: 'apache' },
};

const WEB_PORTS = new Set([80, 443, 3000, 3001, 4200, 5173, 8000, 8080, 8081, 8443, 8888]);

function words(name: string): string[] {
  return name
    .replace(/([a-z\d])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .split(/[^a-z\d]+/)
    .filter((word) => word && !/^\d+$/.test(word));
}

function wordOf(list: readonly string[], known: ReadonlySet<string>): string | null {
  return [...list].reverse().find((word) => known.has(word)) ?? null;
}

function answer(found: Found, reason: RecognitionReason, clue: string, sure: boolean, helper = false): Recognition {
  return { engine: null, framework: null, product: null, label: null, ...found, helper, sure, reason, clue };
}

export function plainImage(value: string | undefined): string {
  return (value ?? '').trim().replace(/@sha256:.*$/i, '');
}

export function recognize(sighting: Sighting): Recognition {
  const picture = plainImage(sighting.image);
  const name = sighting.name.trim();
  if (HELPER_NAME.test(name) || CERTIFICATE_HELPER.test(name)) return answer({ kind: 'worker' }, 'helper', name, true, true);
  if (picture && HELPER_IMAGE.test(picture)) return answer({ kind: 'worker' }, 'helper', picture, true, true);
  if (picture) {
    const known = IMAGES.find(([pattern]) => pattern.test(picture));
    if (known) return answer(known[1], 'image', picture, true);
  }
  const typed = sighting.type ? TYPES[sighting.type] : undefined;
  if (typed) return answer(typed, picture ? 'image' : 'name', picture || name, true);
  const settings = SETTINGS.find(([pattern]) => sighting.env?.some((key) => pattern.test(key)));
  if (settings) return answer(settings[1], 'settings', sighting.env?.find((key) => settings[0].test(key)) ?? '', true);
  const list = words(name);
  const last = list.at(-1) ?? '';
  const worker = wordOf(list, WORKER_WORDS);
  const product = PRODUCT_NAMES.find(([pattern]) => pattern.test(name));
  if (product && !worker) return answer(product[1], 'name', name, true);
  if (API_WORDS.has(last) && !VAGUE_WORDS.has(last)) return answer({ kind: 'api' }, 'name', last, true);
  if (WEB_WORDS.has(last)) return answer({ kind: 'webapp' }, 'name', last, true);
  if (worker) return answer({ kind: 'worker' }, 'name', worker, true);
  const web = wordOf(list, WEB_WORDS);
  if (web && !(VAGUE_WORDS.has(last) && last !== 'app')) return answer({ kind: 'webapp' }, 'name', web, last === 'app');
  const api = wordOf(list, API_WORDS);
  const port = sighting.ports?.find((item) => WEB_PORTS.has(item)) ?? sighting.ports?.[0];
  if (api) return answer({ kind: 'api' }, 'name', api, Boolean(sighting.served || port));
  if (sighting.served || port) return answer({ kind: 'api' }, 'port', port ? String(port) : '', false);
  return answer({ kind: 'worker' }, 'none', '', false);
}

export const CORRECTABLE_KINDS = ['worker', 'api', 'webapp', 'proxy', 'zitadel'] as const;

export function looksWrong(kind: ResourceKind, found: Recognition): boolean {
  if (found.kind === kind || found.kind === 'worker' || !(CORRECTABLE_KINDS as readonly string[]).includes(found.kind)) return false;
  if (kind === 'worker') return found.reason !== 'none' && found.reason !== 'port';
  return kind === 'api' && found.sure && (found.reason === 'image' || found.reason === 'settings' || found.kind === 'zitadel' || found.kind === 'proxy');
}
