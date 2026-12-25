'use client';

import { connectionKindsFor } from '@/core/providers/registry';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { ApiConfig, ClickHouseConfig, ClusterConfig, EndpointConfig, MachineConfig, NatsConfig, PostgresConfig, RedisConfig, ResourceConfig, ResourceKind, ServerHost, TlsConfig, WorkerConfig } from '@/core/resources/kinds';
import {
  API_HEALTH_DEFAULT,
  API_PLATFORMS,
  CLUSTERABLE_KINDS,
  DEFAULT_INTERVAL_SEC,
  HTTP_AUTH_DEFAULT,
  POSTGRES_SSL_MODES,
  REDIS_PLATFORMS,
  RESOURCE_KINDS,
  roleOf,
  SECRET_FIELDS,
  SERVER_HOST_DEFAULT,
  TLS_DEFAULT,
  WORKER_PLATFORMS,
} from '@/core/resources/kinds';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { Segmented } from '@/shared/ui/interactive';
import { SelectBox } from '@/shared/ui/select-box';
import type { TestResult } from '../actions';
import { saveResourceAction, testResourceAction } from '../actions';
import { Advanced, HttpAuthFields, SecretInput, TlsFields } from './access-fields';
import type { PlatformValue } from './platform-fields';
import { PlatformFields } from './platform-fields';
import { ServerHostFields } from './server-host-fields';

export interface ResourceFormValue {
  id: string | null;
  kind: ResourceKind;
  name: string;
  description: string;
  intervalSec: number;
  enabled: boolean;
  credentialId: string | null;
  hasSecret: boolean;
  secretFields: string[];
  config: ResourceConfig;
}

const NATS_DEFAULT: NatsConfig = {
  monitorUrl: '',
  monitorAuth: HTTP_AUTH_DEFAULT,
  monitorTls: TLS_DEFAULT,
  serverUrl: '',
  account: '',
  authMode: 'none',
  username: '',
  clientTls: TLS_DEFAULT,
  ...SERVER_HOST_DEFAULT,
  dlqStreams: [],
};

const WORKER_DEFAULT: WorkerConfig = {
  platform: 'none',
  cloudRun: { project: '', region: '', name: '' },
  kubernetes: { apiUrl: '', namespace: 'default', workload: 'deployment', name: '', container: '', tls: TLS_DEFAULT },
  docker: { host: '', socketPath: '/var/run/docker.sock', container: '', composeProject: '', composeService: '', composeFile: '', tls: TLS_DEFAULT },
  natsConnectionName: '',
  concurrency: 1,
};

const API_DEFAULT: ApiConfig = {
  platform: 'none',
  cloudRun: { project: '', region: '', name: '' },
  kubernetes: { apiUrl: '', namespace: 'default', workload: 'deployment', name: '', container: '', tls: TLS_DEFAULT },
  docker: { host: '', socketPath: '/var/run/docker.sock', container: '', composeProject: '', composeService: '', composeFile: '', tls: TLS_DEFAULT },
  natsConnectionName: '',
  health: API_HEALTH_DEFAULT,
  latencyMs: 2_000,
  errorPct: 1,
};

const REDIS_DEFAULT: RedisConfig = {
  platform: 'self_managed',
  address: '',
  username: '',
  tls: TLS_DEFAULT,
  timeoutMs: 3_000,
  memorystore: { project: '', region: '', instance: '' },
  ...SERVER_HOST_DEFAULT,
};

const CLICKHOUSE_DEFAULT: ClickHouseConfig = {
  url: '',
  username: 'default',
  database: 'default',
  tls: TLS_DEFAULT,
  timeoutMs: 8_000,
  cluster: '',
  ...SERVER_HOST_DEFAULT,
};

const POSTGRES_DEFAULT: PostgresConfig = {
  address: '',
  port: 5432,
  database: 'postgres',
  username: 'postgres',
  sslMode: 'prefer',
  tls: TLS_DEFAULT,
  timeoutMs: 8_000,
  ...SERVER_HOST_DEFAULT,
};

const CLUSTER_DEFAULT: ClusterConfig = { memberKind: 'nats', quorum: null, note: '', entryStreams: [] };

/** A resource that can be a cluster member, for the cluster's member list. */
export interface MemberCandidate {
  id: string;
  name: string;
  kind: string;
  clusterId: string | null;
  clusterName: string | null;
}

const ENDPOINT_DEFAULT: EndpointConfig = {
  target: '',
  method: 'GET',
  expectStatus: '200-399',
  bodyContains: '',
  timeoutMs: 5_000,
  slowMs: 1_000,
  headers: [],
  auth: HTTP_AUTH_DEFAULT,
  tls: TLS_DEFAULT,
};

function list(text: string): string[] {
  return text
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function tlsSet(tls: TlsConfig): boolean {
  return Boolean(tls.ca || tls.cert || tls.serverName || tls.insecure);
}

function headerLines(text: string): { name: string; value: string }[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.includes(':'))
    .map((line) => ({ name: line.slice(0, line.indexOf(':')).trim(), value: line.slice(line.indexOf(':') + 1).trim() }))
    .filter((header) => header.name);
}

export function ResourceForm({
  projectId,
  slug,
  initial,
  credentials,
  candidates = [],
  initialMembers = [],
  initialKind,
}: {
  projectId: string;
  slug: string;
  initial?: ResourceFormValue;
  credentials: { id: string; name: string; label: string; kind: string }[];
  /** Resources that could be members of a cluster. */
  candidates?: MemberCandidate[];
  initialMembers?: string[];
  /** The kind a new resource starts as, from the page's address. */
  initialKind?: ResourceKind;
}) {
  const t = useTranslator();
  const router = useRouter();
  const [kind, setKind] = useState<ResourceKind>(initial?.kind ?? initialKind ?? 'nats');
  const [name, setName] = useState(initial?.name ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [intervalSec, setIntervalSec] = useState(initial?.intervalSec ?? DEFAULT_INTERVAL_SEC[kind]);
  const [enabled, setEnabled] = useState(initial?.enabled ?? true);
  const [credentialId, setCredentialId] = useState<string | null>(initial?.credentialId ?? null);
  const [nats, setNats] = useState<NatsConfig>(initial?.kind === 'nats' ? { ...NATS_DEFAULT, ...(initial.config as Partial<NatsConfig>) } : NATS_DEFAULT);
  const [worker, setWorker] = useState<WorkerConfig>(initial?.kind === 'worker' ? { ...WORKER_DEFAULT, ...(initial.config as Partial<WorkerConfig>) } : WORKER_DEFAULT);
  const [api, setApi] = useState<ApiConfig>(initial?.kind === 'api' ? { ...API_DEFAULT, ...(initial.config as Partial<ApiConfig>) } : API_DEFAULT);
  const [redis, setRedis] = useState<RedisConfig>(initial?.kind === 'redis' ? { ...REDIS_DEFAULT, ...(initial.config as Partial<RedisConfig>) } : REDIS_DEFAULT);
  const [endpoint, setEndpoint] = useState<EndpointConfig>(initial?.kind === 'endpoint' ? { ...ENDPOINT_DEFAULT, ...(initial.config as Partial<EndpointConfig>) } : ENDPOINT_DEFAULT);
  const [postgres, setPostgres] = useState<PostgresConfig>(initial?.kind === 'postgres' ? { ...POSTGRES_DEFAULT, ...(initial.config as Partial<PostgresConfig>) } : POSTGRES_DEFAULT);
  const [clickhouse, setClickHouse] = useState<ClickHouseConfig>(initial?.kind === 'clickhouse' ? { ...CLICKHOUSE_DEFAULT, ...(initial.config as Partial<ClickHouseConfig>) } : CLICKHOUSE_DEFAULT);
  const [cluster, setCluster] = useState<ClusterConfig>(initial?.kind === 'cluster' ? { ...CLUSTER_DEFAULT, ...(initial.config as Partial<ClusterConfig>) } : CLUSTER_DEFAULT);
  const machine = initial?.kind === 'machine' ? (initial.config as MachineConfig) : null;
  const [members, setMembers] = useState<string[]>(initialMembers);
  const [headersText, setHeadersText] = useState(endpoint.headers.map((header) => `${header.name}: ${header.value}`).join('\n'));
  const [healthHeadersText, setHealthHeadersText] = useState(api.health.headers.map((header) => `${header.name}: ${header.value}`).join('\n'));
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [clearSecret, setClearSecret] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [test, setTest] = useState<TestResult | null>(null);
  const [pending, start] = useTransition();
  const [testing, startTest] = useTransition();
  const stored = new Set(initial?.secretFields ?? []);
  const secret = (field: string) => secrets[field] ?? '';
  const setSecret = (field: string, value: string) => setSecrets((current) => ({ ...current, [field]: value }));

  const config = (): ResourceConfig => {
    switch (kind) {
      case 'nats':
        return nats;
      case 'redis':
        return redis;
      case 'clickhouse':
        return clickhouse;
      case 'postgres':
        return postgres;
      case 'cluster':
        return cluster;
      case 'worker':
        return worker;
      case 'api':
        return { ...api, health: { ...api.health, headers: headerLines(healthHeadersText) } };
      case 'machine':
        return machine ?? { address: '' };
      default:
        return { ...endpoint, headers: headerLines(headersText) };
    }
  };
  const input = () => ({
    kind,
    name,
    description,
    config: config(),
    secrets: Object.fromEntries(Object.entries(secrets).filter(([, value]) => value)),
    clearSecrets: clearSecret ? [...SECRET_FIELDS[kind]] : [],
    credentialId,
    intervalSec: Number(intervalSec),
    enabled,
    ...(kind === 'cluster' ? { members: members.filter((id) => candidates.some((candidate) => candidate.id === id && candidate.kind === cluster.memberKind)) } : {}),
  });

  const patchNats = (patch: Partial<NatsConfig>) => setNats((current) => ({ ...current, ...patch }));
  const patchWorker = (patch: Partial<WorkerConfig>) => setWorker((current) => ({ ...current, ...patch }));
  const patchEndpoint = (patch: Partial<EndpointConfig>) => setEndpoint((current) => ({ ...current, ...patch }));
  const patchApi = (patch: Partial<ApiConfig>) => setApi((current) => ({ ...current, ...patch }));
  const patchRedis = (patch: Partial<RedisConfig>) => setRedis((current) => ({ ...current, ...patch }));
  const patchHealth = (patch: Partial<ApiConfig['health']>) => setApi((current) => ({ ...current, health: { ...current.health, ...patch } }));
  const patchClickHouse = (patch: Partial<ClickHouseConfig>) => setClickHouse((current) => ({ ...current, ...patch }));
  const patchPostgres = (patch: Partial<PostgresConfig>) => setPostgres((current) => ({ ...current, ...patch }));
  const patchCluster = (patch: Partial<ClusterConfig>) => setCluster((current) => ({ ...current, ...patch }));
  const serviceKinds = initial && roleOf(initial.kind) === 'service';
  const hostCredential = (prefix: string) => (host: ServerHost) => credentialSelect(`${prefix}-cred`, host === 'gce' ? null : host);

  /** A service changing between worker and API keeps where it runs and how it is reached; the platform must be one the new kind has. */
  const switchService = (next: ResourceKind) => {
    if (next === kind) return;
    if (next === 'api') {
      const cron = worker.kubernetes.workload === 'cronjob';
      const platform = (API_PLATFORMS as readonly string[]).includes(worker.platform) && !(cron && worker.platform === 'kubernetes') ? (worker.platform as ApiConfig['platform']) : 'none';
      const kubernetes = { ...worker.kubernetes, workload: cron ? 'deployment' : worker.kubernetes.workload } as ApiConfig['kubernetes'];
      setApi((current) => ({ ...current, platform, cloudRun: worker.cloudRun, kubernetes, docker: worker.docker, natsConnectionName: worker.natsConnectionName }));
    } else if (next === 'worker') {
      setWorker((current) => ({ ...current, platform: api.platform, cloudRun: api.cloudRun, kubernetes: api.kubernetes, docker: api.docker, natsConnectionName: api.natsConnectionName }));
    }
    setKind(next);
  };

  /** The connections that fit a platform: Google Cloud keys for Cloud Run and Memorystore, an engine for Docker, a cluster for Kubernetes. */
  const fitting = (platform: string | null) => {
    const kinds = connectionKindsFor(platform);
    return kinds.length ? credentials.filter((credential) => (kinds as readonly string[]).includes(credential.kind)) : credentials.filter((credential) => credential.kind.startsWith('gcp'));
  };
  const credentialSelect = (id: string, platform: string | null = null) => {
    const options = fitting(platform);
    const engine = platform === 'docker' || platform === 'kubernetes';
    return (
      <div className="field">
        <label htmlFor={id}>{engine ? t('resources.field.connection') : t('resources.field.credential')}</label>
        <SelectBox id={id} className="select" value={options.some((credential) => credential.id === credentialId) ? credentialId ?? '' : ''} onChange={(event) => setCredentialId(event.target.value || null)}>
          <option value="">{engine ? t('resources.field.manualConnection') : t('resources.field.noCredential')}</option>
          {options.map((credential) => (
            <option key={credential.id} value={credential.id}>
              {credential.name} · {credential.label}
            </option>
          ))}
        </SelectBox>
        {engine && !options.length ? <span className="hint">{t('resources.field.noConnections')}</span> : null}
      </div>
    );
  };
  const connectedFor = (platform: string) => fitting(platform).some((credential) => credential.id === credentialId) && (platform === 'docker' || platform === 'kubernetes');

  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault();
        start(async () => {
          setError(null);
          const result = await saveResourceAction(projectId, initial?.id ?? null, input());
          if ('error' in result) setError(result.error);
          else router.push(`/p/${slug}/resources/${result.id}`);
        });
      }}
    >
      {!initial ? (
        <div className="field">
          <span className="label">{t('resources.field.kind')}</span>
          <Segmented
            value={kind}
            onChange={(value) => {
              setKind(value);
              setIntervalSec(DEFAULT_INTERVAL_SEC[value]);
              setSecrets({});
            }}
            options={RESOURCE_KINDS.filter((value) => value !== 'machine' || kind === 'machine').map((value) => ({ value, label: t(`kind.${value}`) }))}
          />
          <span className="hint">{t(`resources.kindHint.${kind}`)}</span>
        </div>
      ) : serviceKinds ? (
        <div className="field">
          <span className="label">{t('resources.field.kind')}</span>
          <Segmented
            value={kind}
            onChange={switchService}
            options={[
              { value: 'worker', label: t('kind.worker') },
              { value: 'api', label: t('kind.api') },
            ]}
          />
          <span className="hint">{kind !== initial.kind ? t('resources.kindSwitch.changing', { from: t(`kind.${initial.kind}`), to: t(`kind.${kind}`) }) : t('resources.kindSwitch.hint')}</span>
        </div>
      ) : null}

      <div className="form-grid">
        <div className="field">
          <label htmlFor="r-name">{t('resources.field.name')}</label>
          <input id="r-name" className="input" value={name} onChange={(event) => setName(event.target.value)} required />
        </div>
        <div className="field">
          <label htmlFor="r-interval">{t('resources.field.interval')}</label>
          <input id="r-interval" className="input" type="number" min={2} max={3600} value={intervalSec} onChange={(event) => setIntervalSec(Number(event.target.value))} />
          <span className="hint">{t('resources.field.intervalHint')}</span>
        </div>
        <div className="field full">
          <label htmlFor="r-description">{t('resources.field.description')}</label>
          <input id="r-description" className="input" value={description} onChange={(event) => setDescription(event.target.value)} />
        </div>
      </div>

      {kind === 'nats' ? (
        <>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="n-monitor">{t('nats.field.monitorUrl')}</label>
              <input id="n-monitor" className="input mono" value={nats.monitorUrl} onChange={(event) => patchNats({ monitorUrl: event.target.value })} required />
              <span className="hint">{t('nats.field.monitorHint')}</span>
            </div>
            <div className="field">
              <label htmlFor="n-server">{t('nats.field.serverUrl')}</label>
              <input id="n-server" className="input mono" value={nats.serverUrl} onChange={(event) => patchNats({ serverUrl: event.target.value })} />
              <span className="hint">{t('nats.field.serverHint')}</span>
            </div>
            <div className="field">
              <label htmlFor="n-auth">{t('nats.field.auth')}</label>
              <SelectBox id="n-auth" className="select" value={nats.authMode} onChange={(event) => patchNats({ authMode: event.target.value as NatsConfig['authMode'] })}>
                <option value="none">{t('nats.auth.none')}</option>
                <option value="token">{t('nats.auth.token')}</option>
                <option value="userpass">{t('nats.auth.userpass')}</option>
                <option value="nkey">{t('nats.auth.nkey')}</option>
                <option value="creds">{t('nats.auth.creds')}</option>
              </SelectBox>
            </div>
            {nats.authMode === 'token' ? <SecretInput id="n-token" label={t('nats.field.token')} value={secret('token')} stored={stored.has('token')} onChange={(value) => setSecret('token', value)} /> : null}
            {nats.authMode === 'userpass' ? (
              <>
                <div className="field">
                  <label htmlFor="n-user">{t('nats.field.username')}</label>
                  <input id="n-user" className="input" value={nats.username} onChange={(event) => patchNats({ username: event.target.value })} autoComplete="off" />
                </div>
                <SecretInput id="n-pass" label={t('nats.field.password')} value={secret('password')} stored={stored.has('password')} onChange={(value) => setSecret('password', value)} />
              </>
            ) : null}
            {nats.authMode === 'nkey' ? (
              <SecretInput id="n-nkey" label={t('nats.field.nkeySeed')} value={secret('nkeySeed')} stored={stored.has('nkeySeed')} onChange={(value) => setSecret('nkeySeed', value)} hint={t('nats.field.nkeyHint')} />
            ) : null}
            {nats.authMode === 'creds' ? (
              <SecretInput id="n-creds" label={t('nats.field.creds')} value={secret('creds')} stored={stored.has('creds')} onChange={(value) => setSecret('creds', value)} multiline hint={t('nats.field.credsHint')} />
            ) : null}
            <div className="field">
              <label htmlFor="n-account">{t('nats.field.account')}</label>
              <input id="n-account" className="input mono" value={nats.account} onChange={(event) => patchNats({ account: event.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="n-dlq">{t('nats.field.dlq')}</label>
              <input id="n-dlq" className="input mono" value={nats.dlqStreams.join(', ')} onChange={(event) => patchNats({ dlqStreams: list(event.target.value) })} />
              <span className="hint">{t('nats.field.dlqHint')}</span>
            </div>
            <ServerHostFields prefix="n" value={nats} onChange={patchNats} credential={hostCredential('n')} />
          </div>
          <Advanced title={t('access.monitorSection')} open={nats.monitorAuth.mode !== 'none' || tlsSet(nats.monitorTls)}>
            <div className="field full">
              <span className="hint">{t('access.monitorHint')}</span>
            </div>
            <HttpAuthFields
              prefix="nm"
              value={nats.monitorAuth}
              onChange={(value) => patchNats({ monitorAuth: value })}
              secret={{ password: secret('monitorPassword'), token: secret('monitorToken'), header: secret('monitorHeader') }}
              stored={{ password: stored.has('monitorPassword'), token: stored.has('monitorToken'), header: stored.has('monitorHeader') }}
              onSecret={(field, value) => setSecret(field === 'password' ? 'monitorPassword' : field === 'token' ? 'monitorToken' : 'monitorHeader', value)}
            />
            <TlsFields prefix="nmt" value={nats.monitorTls} onChange={(value) => patchNats({ monitorTls: value })} keyValue={secret('monitorKey')} keyStored={stored.has('monitorKey')} onKey={(value) => setSecret('monitorKey', value)} />
          </Advanced>
          <Advanced title={t('access.clientTlsSection')} open={tlsSet(nats.clientTls)}>
            <TlsFields prefix="nct" value={nats.clientTls} onChange={(value) => patchNats({ clientTls: value })} keyValue={secret('clientKey')} keyStored={stored.has('clientKey')} onKey={(value) => setSecret('clientKey', value)} />
          </Advanced>
        </>
      ) : null}

      {kind === 'worker' ? (
        <div className="form-grid">
          <PlatformFields
            value={worker}
            platforms={WORKER_PLATFORMS}
            hintPrefix="worker.platformHint"
            nameLabel="worker.field.serviceName"
            onChange={(patch: Partial<PlatformValue>) => patchWorker(patch as Partial<WorkerConfig>)}
            secret={secret}
            stored={stored}
            onSecret={setSecret}
            credential={credentialSelect('w-cred', worker.platform)}
            connected={connectedFor(worker.platform)}
          />
          <div className="field">
            <label htmlFor="w-conn">{t('worker.field.connectionName')}</label>
            <input id="w-conn" className="input mono" value={worker.natsConnectionName} onChange={(event) => patchWorker({ natsConnectionName: event.target.value })} />
            <span className="hint">{t('worker.field.connectionNameHint')}</span>
          </div>
          <div className="field">
            <label htmlFor="w-concurrency">{t('worker.field.concurrency')}</label>
            <input id="w-concurrency" className="input" type="number" min={1} value={worker.concurrency} onChange={(event) => patchWorker({ concurrency: Number(event.target.value) || 1 })} />
            <span className="hint">{t('worker.field.concurrencyHint')}</span>
          </div>
          <div className="field">
            <label htmlFor="w-rate">{t('worker.field.perInstanceRate')}</label>
            <input
              id="w-rate"
              className="input"
              type="number"
              min={0}
              step="0.1"
              value={worker.perInstanceRate ?? ''}
              onChange={(event) => patchWorker({ perInstanceRate: event.target.value ? Number(event.target.value) : undefined })}
            />
            <span className="hint">{t('worker.field.perInstanceRateHint')}</span>
          </div>
        </div>
      ) : null}

      {kind === 'redis' ? (
        <>
          <div className="form-grid">
            <div className="field full">
              <span className="label">{t('redis.field.platform')}</span>
              <Segmented value={redis.platform} onChange={(platform) => patchRedis({ platform })} options={REDIS_PLATFORMS.map((platform) => ({ value: platform, label: t(`redis.platform.${platform}` as MessageKey) }))} />
              <span className="hint">{t(`redis.platformHint.${redis.platform}` as MessageKey)}</span>
            </div>
            {redis.platform === 'gcp_memorystore' ? (
              <>
                <div className="field">
                  <label htmlFor="rd-project">{t('gcp.field.project')}</label>
                  <input id="rd-project" className="input mono" value={redis.memorystore.project} onChange={(event) => patchRedis({ memorystore: { ...redis.memorystore, project: event.target.value } })} required />
                </div>
                <div className="field">
                  <label htmlFor="rd-region">{t('gcp.field.region')}</label>
                  <input id="rd-region" className="input mono" value={redis.memorystore.region} onChange={(event) => patchRedis({ memorystore: { ...redis.memorystore, region: event.target.value } })} required />
                </div>
                <div className="field">
                  <label htmlFor="rd-instance">{t('redis.field.instance')}</label>
                  <input id="rd-instance" className="input mono" value={redis.memorystore.instance} onChange={(event) => patchRedis({ memorystore: { ...redis.memorystore, instance: event.target.value } })} required />
                </div>
                {credentialSelect('rd-cred', 'gcp_memorystore')}
              </>
            ) : null}
            <div className="field full">
              <label htmlFor="rd-address">{t('redis.field.address')}</label>
              <input
                id="rd-address"
                className="input mono"
                value={redis.address}
                onChange={(event) => patchRedis({ address: event.target.value })}
                required={redis.platform === 'self_managed'}
               
              />
              <span className="hint">{t(redis.platform === 'self_managed' ? 'redis.field.addressHint' : 'redis.field.addressManagedHint')}</span>
            </div>
            <div className="field">
              <label htmlFor="rd-user">{t('redis.field.username')}</label>
              <input id="rd-user" className="input mono" value={redis.username} onChange={(event) => patchRedis({ username: event.target.value })} autoComplete="off" />
              <span className="hint">{t('redis.field.usernameHint')}</span>
            </div>
            <SecretInput id="rd-pass" label={t('redis.field.password')} value={secret('password')} stored={stored.has('password')} onChange={(value) => setSecret('password', value)} hint={t('redis.field.passwordHint')} />
            <div className="field">
              <label htmlFor="rd-timeout">{t('endpoint.field.timeout')}</label>
              <input id="rd-timeout" className="input" type="number" min={100} max={30_000} value={redis.timeoutMs} onChange={(event) => patchRedis({ timeoutMs: Number(event.target.value) || 3_000 })} />
            </div>
            {redis.platform === 'self_managed' ? <ServerHostFields prefix="rd" value={redis} onChange={patchRedis} credential={hostCredential('rd')} /> : null}
          </div>
          <Advanced title={t('access.tlsSection')} open={tlsSet(redis.tls)}>
            <div className="field full">
              <span className="hint">{t('redis.field.tlsHint')}</span>
            </div>
            <TlsFields prefix="rt" value={redis.tls} onChange={(value) => patchRedis({ tls: value })} keyValue={secret('key')} keyStored={stored.has('key')} onKey={(value) => setSecret('key', value)} />
          </Advanced>
        </>
      ) : null}

      {kind === 'clickhouse' ? (
        <>
          <div className="form-grid">
            <div className="field full">
              <label htmlFor="ch-url">{t('clickhouse.field.url')}</label>
              <input id="ch-url" className="input mono" value={clickhouse.url} onChange={(event) => patchClickHouse({ url: event.target.value })} placeholder="http://clickhouse:8123" required />
              <span className="hint">{t('clickhouse.field.urlHint')}</span>
            </div>
            <div className="field">
              <label htmlFor="ch-user">{t('clickhouse.field.username')}</label>
              <input id="ch-user" className="input mono" value={clickhouse.username} onChange={(event) => patchClickHouse({ username: event.target.value })} autoComplete="off" />
              <span className="hint">{t('clickhouse.field.usernameHint')}</span>
            </div>
            <SecretInput id="ch-pass" label={t('clickhouse.field.password')} value={secret('password')} stored={stored.has('password')} onChange={(value) => setSecret('password', value)} />
            <div className="field">
              <label htmlFor="ch-db">{t('clickhouse.field.database')}</label>
              <input id="ch-db" className="input mono" value={clickhouse.database} onChange={(event) => patchClickHouse({ database: event.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="ch-cluster">{t('clickhouse.field.cluster')}</label>
              <input id="ch-cluster" className="input mono" value={clickhouse.cluster} onChange={(event) => patchClickHouse({ cluster: event.target.value })} />
              <span className="hint">{t('clickhouse.field.clusterHint')}</span>
            </div>
            <div className="field">
              <label htmlFor="ch-timeout">{t('endpoint.field.timeout')}</label>
              <input id="ch-timeout" className="input" type="number" min={500} max={60_000} value={clickhouse.timeoutMs} onChange={(event) => patchClickHouse({ timeoutMs: Number(event.target.value) || 8_000 })} />
            </div>
            <ServerHostFields prefix="ch" value={clickhouse} onChange={patchClickHouse} credential={hostCredential('ch')} />
          </div>
          <Advanced title={t('access.tlsSection')} open={tlsSet(clickhouse.tls)}>
            <div className="field full">
              <span className="hint">{t('clickhouse.field.tlsHint')}</span>
            </div>
            <TlsFields prefix="cht" value={clickhouse.tls} onChange={(value) => patchClickHouse({ tls: value })} keyValue={secret('key')} keyStored={stored.has('key')} onKey={(value) => setSecret('key', value)} />
          </Advanced>
        </>
      ) : null}

      {kind === 'postgres' ? (
        <>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="pg-address">{t('postgres.field.address')}</label>
              <input id="pg-address" className="input mono" value={postgres.address} onChange={(event) => patchPostgres({ address: event.target.value.trim() })} placeholder="db.internal" required />
              <span className="hint">{t('postgres.field.addressHint')}</span>
            </div>
            <div className="field">
              <label htmlFor="pg-port">{t('postgres.field.port')}</label>
              <input id="pg-port" className="input" type="number" min={1} max={65_535} value={postgres.port} onChange={(event) => patchPostgres({ port: Number(event.target.value) || 5432 })} />
            </div>
            <div className="field">
              <label htmlFor="pg-user">{t('postgres.field.username')}</label>
              <input id="pg-user" className="input mono" value={postgres.username} onChange={(event) => patchPostgres({ username: event.target.value })} autoComplete="off" />
              <span className="hint">{t('postgres.field.usernameHint')}</span>
            </div>
            <SecretInput id="pg-pass" label={t('postgres.field.password')} value={secret('password')} stored={stored.has('password')} onChange={(value) => setSecret('password', value)} />
            <div className="field">
              <label htmlFor="pg-db">{t('postgres.field.database')}</label>
              <input id="pg-db" className="input mono" value={postgres.database} onChange={(event) => patchPostgres({ database: event.target.value })} />
              <span className="hint">{t('postgres.field.databaseHint')}</span>
            </div>
            <div className="field">
              <label htmlFor="pg-ssl">{t('postgres.field.sslMode')}</label>
              <SelectBox id="pg-ssl" className="select" value={postgres.sslMode} onChange={(event) => patchPostgres({ sslMode: event.target.value as PostgresConfig['sslMode'] })}>
                {POSTGRES_SSL_MODES.map((mode) => (
                  <option key={mode} value={mode}>
                    {t(`postgres.ssl.${mode}`)}
                  </option>
                ))}
              </SelectBox>
            </div>
            <div className="field">
              <label htmlFor="pg-timeout">{t('endpoint.field.timeout')}</label>
              <input id="pg-timeout" className="input" type="number" min={500} max={60_000} value={postgres.timeoutMs} onChange={(event) => patchPostgres({ timeoutMs: Number(event.target.value) || 8_000 })} />
            </div>
            <ServerHostFields prefix="pg" value={postgres} onChange={patchPostgres} credential={hostCredential('pg')} />
          </div>
          <Advanced title={t('access.tlsSection')} open={tlsSet(postgres.tls)}>
            <div className="field full">
              <span className="hint">{t('postgres.field.tlsHint')}</span>
            </div>
            <TlsFields prefix="pgt" value={postgres.tls} onChange={(value) => patchPostgres({ tls: value })} keyValue={secret('key')} keyStored={stored.has('key')} onKey={(value) => setSecret('key', value)} />
          </Advanced>
        </>
      ) : null}

      {kind === 'cluster' ? (
        <div className="form-grid">
          <div className="field full">
            <span className="label">{t('cluster.field.memberKind')}</span>
            <Segmented
              value={cluster.memberKind}
              onChange={(memberKind) => {
                if (initial) return;
                patchCluster({ memberKind });
                setMembers([]);
              }}
              options={CLUSTERABLE_KINDS.map((value) => ({ value, label: t(`kind.${value}`) }))}
            />
            <span className="hint">{t(initial ? 'cluster.field.memberKindFixed' : 'cluster.field.memberKindHint')}</span>
          </div>
          <div className="field full">
            <span className="label">{t('cluster.field.members')}</span>
            <div className="check-list">
              {candidates
                .filter((candidate) => candidate.kind === cluster.memberKind)
                .map((candidate) => {
                  const elsewhere = Boolean(candidate.clusterId && candidate.clusterId !== initial?.id);
                  return (
                    <label key={candidate.id} className={`check${elsewhere ? ' muted' : ''}`}>
                      <input
                        type="checkbox"
                        disabled={elsewhere}
                        checked={members.includes(candidate.id)}
                        onChange={(event) => setMembers((current) => (event.target.checked ? [...current, candidate.id] : current.filter((id) => id !== candidate.id)))}
                      />
                      {candidate.name}
                      {elsewhere ? <span className="hint"> · {t('cluster.field.inOther', { cluster: candidate.clusterName ?? '—' })}</span> : null}
                    </label>
                  );
                })}
              {!candidates.some((candidate) => candidate.kind === cluster.memberKind) ? <span className="hint">{t('cluster.field.noCandidates', { kind: t(`kind.${cluster.memberKind}`) })}</span> : null}
            </div>
            <span className="hint">{t('cluster.field.membersHint')}</span>
          </div>
          <div className="field">
            <label htmlFor="cl-quorum">{t('cluster.field.quorum')}</label>
            <input
              id="cl-quorum"
              className="input"
              type="number"
              min={1}
              max={64}
              value={cluster.quorum ?? ''}
              placeholder={String(cluster.memberKind === 'nats' ? Math.floor(Math.max(members.length, 1) / 2) + 1 : 1)}
              onChange={(event) => patchCluster({ quorum: event.target.value ? Number(event.target.value) : null })}
            />
            <span className="hint">{t('cluster.field.quorumHint')}</span>
          </div>
          <div className="field">
            <label htmlFor="cl-note">{t('cluster.field.note')}</label>
            <input id="cl-note" className="input" value={cluster.note} onChange={(event) => patchCluster({ note: event.target.value })} />
          </div>
        </div>
      ) : null}

      {kind === 'api' ? (
        <>
          <div className="form-grid">
            <PlatformFields
              value={api}
              platforms={API_PLATFORMS}
              hintPrefix="api.platformHint"
              nameLabel="api.field.serviceName"
              onChange={(patch: Partial<PlatformValue>) => patchApi(patch as Partial<ApiConfig>)}
              secret={secret}
              stored={stored}
              onSecret={setSecret}
              credential={credentialSelect('a-cred', api.platform)}
              connected={connectedFor(api.platform)}
            />
            <div className="field">
              <label htmlFor="a-latency">{t('api.field.latency')}</label>
              <input id="a-latency" className="input" type="number" min={1} max={600_000} value={api.latencyMs} onChange={(event) => patchApi({ latencyMs: Number(event.target.value) || 1 })} />
              <span className="hint">{t('api.field.latencyHint')}</span>
            </div>
            <div className="field">
              <label htmlFor="a-errors">{t('api.field.errorPct')}</label>
              <input id="a-errors" className="input" type="number" min={0.01} max={100} step="any" value={api.errorPct} onChange={(event) => patchApi({ errorPct: Number(event.target.value) || 1 })} />
              <span className="hint">{t('api.field.errorPctHint')}</span>
            </div>
            {api.platform !== 'cloud_run_service' ? (
              <div className="field">
                <label htmlFor="a-concurrency">{t('api.field.concurrency')}</label>
                <input
                  id="a-concurrency"
                  className="input"
                  type="number"
                  min={1}
                  value={api.concurrency ?? ''}
                  onChange={(event) => patchApi({ concurrency: event.target.value ? Number(event.target.value) : undefined })}
                />
                <span className="hint">{t('api.field.concurrencyHint')}</span>
              </div>
            ) : null}
            <div className="field">
              <label htmlFor="a-rate">{t('api.field.perInstanceRate')}</label>
              <input
                id="a-rate"
                className="input"
                type="number"
                min={0}
                step="any"
                value={api.perInstanceRate ?? ''}
                onChange={(event) => patchApi({ perInstanceRate: Number(event.target.value) > 0 ? Number(event.target.value) : undefined })}
              />
              <span className="hint">{t('api.field.perInstanceRateHint')}</span>
            </div>
            <div className="field">
              <label htmlFor="a-conn">{t('worker.field.connectionName')}</label>
              <input id="a-conn" className="input mono" value={api.natsConnectionName} onChange={(event) => patchApi({ natsConnectionName: event.target.value })} />
              <span className="hint">{t('api.field.connectionNameHint')}</span>
            </div>
          </div>
          <div className="form-grid">
            <div className="field full">
              <span className="label">{t('api.health.section')}</span>
              <span className="hint">{t('api.health.sectionHint')}</span>
            </div>
            <div className="field full">
              <label htmlFor="a-health">{t('api.field.healthTarget')}</label>
              <input id="a-health" className="input mono" value={api.health.target} onChange={(event) => patchHealth({ target: event.target.value })} />
              <span className="hint">{t('api.field.healthTargetHint')}</span>
            </div>
            {api.health.target ? (
              <>
                <div className="field">
                  <label htmlFor="a-hmethod">{t('endpoint.field.method')}</label>
                  <SelectBox id="a-hmethod" className="select" value={api.health.method} onChange={(event) => patchHealth({ method: event.target.value as ApiConfig['health']['method'] })}>
                    <option value="GET">GET</option>
                    <option value="HEAD">HEAD</option>
                  </SelectBox>
                </div>
                <div className="field">
                  <label htmlFor="a-hexpect">{t('endpoint.field.expect')}</label>
                  <input id="a-hexpect" className="input mono" value={api.health.expectStatus} onChange={(event) => patchHealth({ expectStatus: event.target.value })} />
                  <span className="hint">{t('endpoint.field.expectHint')}</span>
                </div>
                <div className="field">
                  <label htmlFor="a-hbody">{t('endpoint.field.bodyContains')}</label>
                  <input id="a-hbody" className="input mono" value={api.health.bodyContains} onChange={(event) => patchHealth({ bodyContains: event.target.value })} placeholder='"status":"ok"' />
                </div>
                <div className="field">
                  <label htmlFor="a-htimeout">{t('endpoint.field.timeout')}</label>
                  <input id="a-htimeout" className="input" type="number" min={100} max={60_000} value={api.health.timeoutMs} onChange={(event) => patchHealth({ timeoutMs: Number(event.target.value) })} />
                </div>
              </>
            ) : null}
          </div>
          {api.health.target ? (
            <Advanced title={t('access.requestSection')} open={api.health.auth.mode !== 'none' || tlsSet(api.health.tls) || Boolean(healthHeadersText)}>
              <div className="field full">
                <label htmlFor="a-hheaders">{t('endpoint.field.headers')}</label>
                <textarea id="a-hheaders" className="textarea" value={healthHeadersText} onChange={(event) => setHealthHeadersText(event.target.value)} placeholder="Accept: application/json" spellCheck={false} />
                <span className="hint">{t('endpoint.field.headersHint')}</span>
              </div>
              <HttpAuthFields
                prefix="ha"
                value={api.health.auth}
                onChange={(value) => patchHealth({ auth: value })}
                secret={{ password: secret('healthPassword'), token: secret('healthToken'), header: secret('healthHeader') }}
                stored={{ password: stored.has('healthPassword'), token: stored.has('healthToken'), header: stored.has('healthHeader') }}
                onSecret={(field, value) => setSecret(field === 'password' ? 'healthPassword' : field === 'token' ? 'healthToken' : 'healthHeader', value)}
              />
              <TlsFields prefix="ht" value={api.health.tls} onChange={(value) => patchHealth({ tls: value })} keyValue={secret('healthKey')} keyStored={stored.has('healthKey')} onKey={(value) => setSecret('healthKey', value)} />
            </Advanced>
          ) : null}
        </>
      ) : null}

      {kind === 'machine' ? (
        <div className="form-grid">
          <div className="field full">
            <label htmlFor="m-address">{t('machine.field.address')}</label>
            <input id="m-address" className="input mono" value={machine?.address ?? ''} readOnly />
            <span className="hint">{t('machine.field.addressHint')}</span>
          </div>
        </div>
      ) : null}

      {kind === 'endpoint' ? (
        <>
          <div className="form-grid">
            <div className="field full">
              <label htmlFor="e-target">{t('endpoint.field.target')}</label>
              <input id="e-target" className="input mono" value={endpoint.target} onChange={(event) => patchEndpoint({ target: event.target.value })} required />
              <span className="hint">{t('endpoint.field.targetHint')}</span>
            </div>
            {!endpoint.target.toLowerCase().startsWith('tcp://') ? (
              <>
                <div className="field">
                  <label htmlFor="e-method">{t('endpoint.field.method')}</label>
                  <SelectBox id="e-method" className="select" value={endpoint.method} onChange={(event) => patchEndpoint({ method: event.target.value as EndpointConfig['method'] })}>
                    <option value="GET">GET</option>
                    <option value="HEAD">HEAD</option>
                  </SelectBox>
                </div>
                <div className="field">
                  <label htmlFor="e-expect">{t('endpoint.field.expect')}</label>
                  <input id="e-expect" className="input mono" value={endpoint.expectStatus} onChange={(event) => patchEndpoint({ expectStatus: event.target.value })} />
                  <span className="hint">{t('endpoint.field.expectHint')}</span>
                </div>
                <div className="field full">
                  <label htmlFor="e-body">{t('endpoint.field.bodyContains')}</label>
                  <input id="e-body" className="input mono" value={endpoint.bodyContains} onChange={(event) => patchEndpoint({ bodyContains: event.target.value })} placeholder='"status":"ok"' />
                </div>
              </>
            ) : null}
            <div className="field">
              <label htmlFor="e-timeout">{t('endpoint.field.timeout')}</label>
              <input id="e-timeout" className="input" type="number" min={100} max={60_000} value={endpoint.timeoutMs} onChange={(event) => patchEndpoint({ timeoutMs: Number(event.target.value) })} />
            </div>
            <div className="field">
              <label htmlFor="e-slow">{t('endpoint.field.slow')}</label>
              <input id="e-slow" className="input" type="number" min={1} max={60_000} value={endpoint.slowMs} onChange={(event) => patchEndpoint({ slowMs: Number(event.target.value) })} />
              <span className="hint">{t('endpoint.field.slowHint')}</span>
            </div>
          </div>
          {!endpoint.target.toLowerCase().startsWith('tcp://') ? (
            <Advanced title={t('access.requestSection')} open={endpoint.auth.mode !== 'none' || tlsSet(endpoint.tls) || Boolean(headersText)}>
              <div className="field full">
                <label htmlFor="e-headers">{t('endpoint.field.headers')}</label>
                <textarea id="e-headers" className="textarea" value={headersText} onChange={(event) => setHeadersText(event.target.value)} placeholder="Accept: application/json" spellCheck={false} />
                <span className="hint">{t('endpoint.field.headersHint')}</span>
              </div>
              <HttpAuthFields
                prefix="ea"
                value={endpoint.auth}
                onChange={(value) => patchEndpoint({ auth: value })}
                secret={{ password: secret('password'), token: secret('token'), header: secret('header') }}
                stored={{ password: stored.has('password'), token: stored.has('token'), header: stored.has('header') }}
                onSecret={(field, value) => setSecret(field, value)}
              />
              <TlsFields prefix="et" value={endpoint.tls} onChange={(value) => patchEndpoint({ tls: value })} keyValue={secret('key')} keyStored={stored.has('key')} onKey={(value) => setSecret('key', value)} />
            </Advanced>
          ) : null}
        </>
      ) : null}

      <div className="row wrap">
        <label className="check">
          <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
          {t('resources.field.enabled')}
        </label>
        {initial?.hasSecret ? (
          <label className="check">
            <input type="checkbox" checked={clearSecret} onChange={(event) => setClearSecret(event.target.checked)} />
            {t('form.clearSecret')}
          </label>
        ) : null}
      </div>

      {test ? (
        <div className={`notice ${test.ok ? 'ok' : 'crit'}`}>
          {test.lines.map((line, index) => (
            <div key={index} className="row small">
              <Icon name={line.ok ? 'check' : 'x'} size={14} />
              {t(line.key as MessageKey, line.params)}
            </div>
          ))}
        </div>
      ) : null}
      {error ? <div className="error-text">{t(error as MessageKey)}</div> : null}

      <div className="row wrap">
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {pending ? <Icon name="refresh" size={14} className="spin" /> : <Icon name="check" size={16} />}
          {initial ? t('common.save') : t('resources.add')}
        </button>
        <button type="button" className="btn" disabled={testing} onClick={() => startTest(async () => setTest(await testResourceAction(projectId, input(), initial?.id ?? null)))}>
          {testing ? <Icon name="refresh" size={14} className="spin" /> : <Icon name="zap" size={16} />}
          {t('resources.test')}
        </button>
      </div>
    </form>
  );
}
