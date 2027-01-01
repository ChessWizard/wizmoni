import { explorerHref, explorerQuery, queriesFor, settingsContext } from '../explorer/catalog';
import type { SettingsTarget } from '../explorer/catalog';
import type { HostType } from '../hosts/target';
import { AWS_HOST_TYPES, AZURE_HOST_TYPES, hostAbilities, hostOf } from '../hosts/target';
import type { LogLevelFilter } from '../logs/query';
import { logsHref, logsReadable } from '../logs/query';
import { describesRemote } from '../remote/model';
import type { Severity } from '../rules/types';

/**
 * Where a finding's evidence can be read: its resource's logs around the time it was seen, the
 * Server Query Explorer question that shows the affected stream, consumer, disk or query, and
 * the page that fixes it (certificates, revisions, backups, the cluster). Every link is a path
 * inside wizmoni and only offered when the resource can answer it.
 */
export const FINDING_LINK_KINDS = ['logs', 'explorer', 'certificates', 'revisions', 'backups', 'cluster', 'remote', 'security'] as const;
export type FindingLinkKind = (typeof FINDING_LINK_KINDS)[number];

export interface FindingLink {
  kind: FindingLinkKind;
  href: string;
}

export interface FindingRef {
  ruleKey: string;
  subject: string;
  severity: Severity;
  firstSeenAt: number;
  lastSeenAt: number;
  resolvedAt: number | null;
}

export interface FindingResource extends SettingsTarget {
  id: string;
  members?: SettingsTarget[];
}

/** Minutes of logs shown before a finding was first seen and after it was last seen. */
export const LOGS_BEFORE_MIN = 10;
export const LOGS_AFTER_MIN = 5;

/** The Explorer question for a rule, by the longest matching key prefix. */
const BY_RULE: readonly [string, string, Record<string, string>?][] = [
  ['nats.client.plaintext', 'nats.connz'],
  ['nats.monitor.public', 'nats.varz'],
  ['nats.jetstream.off', 'nats.jsz'],
  ['nats.storage', 'nats.jsz'],
  ['nats.store.volatile', 'nats.jsz'],
  ['nats.cluster.ungrouped', 'nats.routez'],
  ['nats.', 'nats.varz'],
  ['redis.memory', 'redis.memory'],
  ['redis.maxmemory', 'redis.memory'],
  ['redis.evictions', 'redis.memory'],
  ['redis.oom', 'redis.memory'],
  ['redis.fragmentation', 'redis.memory'],
  ['redis.clients', 'redis.clients'],
  ['redis.rejected_connections', 'redis.clients'],
  ['redis.commands.slow', 'redis.slowlog'],
  ['redis.slowlog', 'redis.slowlog'],
  ['redis.latency', 'redis.latency'],
  ['redis.policy.no_ttl', 'redis.scan'],
  ['redis.', 'redis.info'],
  ['clickhouse.disk', 'ch.disks'],
  ['clickhouse.parts', 'ch.parts'],
  ['clickhouse.inserts', 'ch.parts'],
  ['clickhouse.merges', 'ch.merges'],
  ['clickhouse.mutations', 'ch.mutations'],
  ['clickhouse.queries.failing', 'ch.queries', { status: 'failed' }],
  ['clickhouse.queries.long', 'ch.processes'],
  ['clickhouse.memory', 'ch.processes'],
  ['clickhouse.connections', 'ch.processes'],
  ['clickhouse.replication', 'ch.replication_queue'],
  ['clickhouse.replica', 'ch.replicas'],
  ['clickhouse.keeper', 'ch.replicas'],
  ['clickhouse.', 'ch.errors'],
  ['postgres.connections', 'pg.activity'],
  ['postgres.queries', 'pg.activity'],
  ['postgres.transactions', 'pg.activity', { state: 'idle in transaction' }],
  ['postgres.locks', 'pg.locks'],
  ['postgres.deadlocks', 'pg.locks'],
  ['postgres.cache', 'pg.statements'],
  ['postgres.temp', 'pg.statements'],
  ['postgres.rollbacks', 'pg.databases'],
  ['postgres.wraparound', 'pg.wraparound'],
  ['postgres.replication', 'pg.replication'],
  ['postgres.slots', 'pg.replication'],
  ['postgres.tables', 'pg.tables'],
  ['postgres.', 'pg.activity'],
  ['cluster.member', 'nats.routez'],
  ['cluster.peer', 'nats.routez'],
  ['cluster.version', 'nats.routez'],
  ['cluster.quorum', 'nats.jsz'],
  ['cluster.leader', 'nats.jsz'],
  ['zitadel.projections', 'zt.failed'],
  ['zitadel.logins', 'zt.logins'],
  ['zitadel.roles', 'zt.audit'],
  ['zitadel.policies', 'zt.policies'],
  ['zitadel.pool', 'zt.metrics'],
  ['zitadel.errors', 'zt.metrics'],
  ['zitadel.latency', 'zt.metrics'],
  ['zitadel.', 'zt.instance'],
  ['proxy.backends', 'px.upstreams'],
  ['proxy.site', 'px.sites'],
  ['proxy.config', 'px.config'],
  ['proxy.errors', 'req.paths', { status: '5xx' }],
  ['proxy.client_errors', 'req.clients', { status: '4xx' }],
  ['proxy.latency', 'req.paths'],
  ['proxy.', 'px.status'],
  ['webapp.page', 'web.page'],
  ['webapp.headers', 'web.headers'],
  ['webapp.', 'web.assets'],
  ['endpoint.', 'http.probe'],
  ['api.down', 'http.probe'],
  ['api.health', 'http.probe'],
  ['api.latency', 'http.probe'],
  ['security.postgres.superusers', 'pg.roles'],
  ['security.postgres.weak_hash', 'pg.roles'],
  ['security.postgres.logging', 'pg.settings'],
  ['security.redis.', 'redis.config'],
  ['security.clickhouse.logging', 'ch.settings'],
  ['security.nats.no_auth', 'nats.varz'],
  ['security.nats.open_links', 'nats.routez'],
  ['security.zitadel.login', 'zt.policies'],
  ['security.zitadel.admins', 'zt.admins'],
  ['security.zitadel.tokens', 'zt.tokens'],
  ['security.web.headers', 'web.headers'],
  ['security.web.cookies', 'web.headers'],
  ['security.web.cors', 'web.headers'],
  ['security.web.disclosure', 'web.headers'],
  ['security.proxy.', 'px.config'],
  ['security.attack.', 'req.clients'],
];

const SECURITY_TAB: readonly [RegExp, string][] = [
  [/^security\.exposure$/, 'exposure'],
  [/^security\.(expiry|rotation|personalCredential)$/, 'keys'],
];

function securityHref(slug: string, ruleKey: string, resourceId: string | null): string {
  if (ruleKey.startsWith('security.attack.')) return `/p/${slug}/security?tab=attacks${resourceId ? `&resource=${resourceId}` : ''}`;
  const tab = SECURITY_TAB.find(([pattern]) => pattern.test(ruleKey))?.[1];
  if (tab) return `/p/${slug}/security?tab=${tab}`;
  return resourceId ? `/p/${slug}/resources/${resourceId}/security` : `/p/${slug}/security`;
}

/** Platform rules of services and workers, answered by the host's own question. */
const PLATFORM_RULES = /^(api|worker|proxy|zitadel)\.(not_ready|restarts|cpu|memory|cpu_throttled|platform|no_instances|at_max|capacity|overprovisioned|job_failed)|^security\.(container|run)\.|\.host_(cpu|memory|disk)\.|^redis\.(instance|maintenance|ha\.none|system_memory)|^postgres\.managed\.|^machine\.cloud\./;

const PLATFORM_QUERY: Partial<Record<HostType, string>> = {
  cloud_run_service: 'cloudrun.revisions',
  cloud_run_worker_pool: 'cloudrun.revisions',
  cloud_run_job: 'cloudrun.service',
  kubernetes: 'k8s.pods',
  docker: 'docker.containers',
  gce: 'gce.instance',
  memorystore: 'memorystore.instance',
  ...Object.fromEntries(['cloud_sql', ...AWS_HOST_TYPES, ...AZURE_HOST_TYPES].map((type) => [type, 'cloud.resource'])),
};

function ruleQuery(ruleKey: string, subject: string, host: HostType | null): { query: string; params?: Record<string, string> } | null {
  const [type, ...rest] = subject.split(':');
  const value = rest.join(':');
  if (type === 'consumer' && value.includes('/')) {
    const [stream, ...name] = value.split('/');
    return { query: 'nats.consumer', params: { stream, consumer: name.join('/') } };
  }
  if (type === 'stream' && value) return { query: 'nats.stream', params: { stream: value } };
  if (PLATFORM_RULES.test(ruleKey)) return host && PLATFORM_QUERY[host] ? { query: PLATFORM_QUERY[host] } : null;
  const match = BY_RULE.filter(([prefix]) => ruleKey.startsWith(prefix)).sort((a, b) => b[0].length - a[0].length)[0];
  return match ? { query: match[1], params: match[2] } : null;
}

/** The logs window of a finding: a little before it was first seen up to a little after it was last seen, never past now. */
export function findingLogWindow(finding: FindingRef, now: number): { from: number; to: number; level: LogLevelFilter } {
  const end = finding.resolvedAt ?? finding.lastSeenAt;
  return {
    from: finding.firstSeenAt - LOGS_BEFORE_MIN * 60_000,
    to: Math.min(now, end + LOGS_AFTER_MIN * 60_000),
    level: finding.severity === 'INFO' ? 'all' : 'warn',
  };
}

export function findingLinks(slug: string, finding: FindingRef, resource: FindingResource | null, now: number): FindingLink[] {
  const links: FindingLink[] = [];
  if (finding.ruleKey.startsWith('backup.')) {
    const policy = finding.subject.startsWith('policy:') ? finding.subject.slice('policy:'.length) : '';
    links.push({ kind: 'backups', href: `/p/${slug}/backups${policy ? `?policy=${encodeURIComponent(policy)}` : ''}` });
  }
  if (finding.ruleKey.startsWith('security.')) links.push({ kind: 'security', href: securityHref(slug, finding.ruleKey, resource?.id ?? null) });
  if (!resource) return links;
  const base = `/p/${slug}/resources/${resource.id}`;
  const members = resource.members ?? [];
  const targets = resource.kind === 'cluster' ? members : [resource];
  if (targets.some(logsReadable)) {
    const window = findingLogWindow(finding, now);
    const source = resource.kind === 'cluster' && finding.subject.startsWith('member:') ? finding.subject.slice('member:'.length) : '';
    links.push({ kind: 'logs', href: logsHref(slug, resource.id, { from: window.from, to: window.to, level: window.level, source }) });
  }
  const host = resource.kind === 'cluster' ? null : hostOf(resource.kind, resource.config).type;
  const wanted = resource.kind === 'zitadel' && finding.ruleKey.startsWith('security.attack.') ? { query: 'zt.logins' } : ruleQuery(finding.ruleKey, finding.subject, host);
  if (wanted) {
    const offered = queriesFor(settingsContext(resource, members)).some((query) => query.id === wanted.query);
    const definition = explorerQuery(wanted.query);
    const params = Object.fromEntries(Object.entries(wanted.params ?? {}).filter(([name]) => definition?.params.some((param) => param.name === name)));
    if (offered && definition) links.push({ kind: 'explorer', href: explorerHref(slug, resource.id, wanted.query, params) });
  }
  if (finding.ruleKey.startsWith('cert.') || finding.ruleKey.endsWith('cert_expiring')) links.push({ kind: 'certificates', href: `${base}/certificates` });
  if (/^(api|worker|proxy|zitadel)\.(not_ready|restarts)/.test(finding.ruleKey) && targets.some((target) => hostAbilities(hostOf(target.kind, target.config)).revisions !== null)) {
    links.push({ kind: 'revisions', href: `${base}/revisions` });
  }
  if (finding.ruleKey === 'cluster.relations.members' || finding.ruleKey.startsWith('stack.')) links.push({ kind: 'cluster', href: base });
  if (/\.(down|restarting|not_ready|restarts)$/.test(finding.ruleKey) && targets.some((target) => describesRemote(target.config))) links.push({ kind: 'remote', href: `/p/${slug}/onprem?tab=remote` });
  return links;
}
