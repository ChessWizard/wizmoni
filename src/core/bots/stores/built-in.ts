import type { ClickHouseStoreConfig } from './model';

export const INSTALLED_ID = 'built-in';
export const DOCKER_ID = 'built-in-docker';
export type StoreOrigin = 'own' | 'installer' | 'docker';

export function originOf(id: string): StoreOrigin {
  if (id === INSTALLED_ID) return 'installer';
  return id === DOCKER_ID ? 'docker' : 'own';
}

export const STORE_NAMES: Record<Exclude<StoreOrigin, 'own'>, string> = { installer: 'wizmoni ClickHouse', docker: 'wizmoni ClickHouse (Docker)' };

export const CLICKHOUSE_IMAGE = 'clickhouse/clickhouse-server';
export const CLICKHOUSE_TAG = '26.8';
export const CLICKHOUSE_DOWNLOAD_MB = 280;
export const STORE_CONTAINER = 'wizmoni-clickhouse';
export const STORE_VOLUME = 'wizmoni-clickhouse';
export const STORE_NETWORK = 'wizmoni-conversations';
export const STORE_LABEL = 'wizmoni.role';
export const STORE_ROLE = 'conversations';
export const STORE_USER = 'wizmoni';
export const STORE_PORT = 8123;
export const CONFIG_FOLDER = '/etc/clickhouse-server/config.d';
export const CONFIG_FILE = 'wizmoni.xml';

export interface StoreAccount {
  config: ClickHouseStoreConfig;
  password: string;
}

export function accountFrom(address: string | undefined): StoreAccount | null {
  const text = address?.trim();
  if (!text) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  return { config: { kind: 'clickhouse', url: url.origin, database: decodeURIComponent(url.pathname.replace(/^\/+|\/+$/g, '')) || 'default', username: decodeURIComponent(url.username) || 'default', ca: '' }, password: decodeURIComponent(url.password) };
}

const GIB = 1024 ** 3;

export function memoryFor(total: number): number {
  return Math.round(Math.min(4 * GIB, Math.max(GIB, total / 2)));
}

export interface ContainerAsked {
  password: string;
  memory: number;
  network: string | null;
  port: number | null;
}

export function containerBody({ password, memory, network, port }: ContainerAsked) {
  const inside = `${STORE_PORT}/tcp`;
  return {
    Image: `${CLICKHOUSE_IMAGE}:${CLICKHOUSE_TAG}`,
    Env: [`CLICKHOUSE_USER=${STORE_USER}`, `CLICKHOUSE_DB=${STORE_USER}`, `CLICKHOUSE_PASSWORD=${password}`],
    Labels: { [STORE_LABEL]: STORE_ROLE },
    ExposedPorts: { [inside]: {} },
    HostConfig: {
      Binds: [`${STORE_VOLUME}:/var/lib/clickhouse`],
      RestartPolicy: { Name: 'unless-stopped' },
      Memory: memory,
      Ulimits: [{ Name: 'nofile', Soft: 262_144, Hard: 262_144 }],
      LogConfig: { Type: 'json-file', Config: { 'max-size': '10m', 'max-file': '5' } },
      ...(port ? { PortBindings: { [inside]: [{ HostIp: '127.0.0.1', HostPort: String(port) }] } } : {}),
      ...(network ? { NetworkMode: network } : {}),
    },
    ...(network ? { NetworkingConfig: { EndpointsConfig: { [network]: { Aliases: [STORE_CONTAINER] } } } } : {}),
  };
}

export const SERVER_CONFIG = `<clickhouse>
    <logger>
        <level>warning</level>
        <console>1</console>
        <log remove="1"/>
        <errorlog remove="1"/>
    </logger>
    <max_server_memory_usage_to_ram_ratio>0.8</max_server_memory_usage_to_ram_ratio>
    <mark_cache_size>268435456</mark_cache_size>
    <mysql_port remove="1"/>
    <postgresql_port remove="1"/>
    <aggregated_zookeeper_log remove="1"/>
    <asynchronous_insert_log remove="1"/>
    <asynchronous_metric_log remove="1"/>
    <backup_log remove="1"/>
    <blob_storage_log remove="1"/>
    <crash_log remove="1"/>
    <error_log remove="1"/>
    <latency_log remove="1"/>
    <metric_log remove="1"/>
    <opentelemetry_span_log remove="1"/>
    <part_log remove="1"/>
    <processors_profile_log remove="1"/>
    <query_log remove="1"/>
    <query_metric_log remove="1"/>
    <query_thread_log remove="1"/>
    <query_views_log remove="1"/>
    <session_log remove="1"/>
    <text_log remove="1"/>
    <trace_log remove="1"/>
</clickhouse>
`;
