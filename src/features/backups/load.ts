import { backupScope, coverageOf, policiesIn } from '@/core/backups/coverage';
import type { BackupStrategy, RetentionRule, TargetKind } from '@/core/backups/types';
import { backupOverdue, backupSubject, gcsTargetSchema, localTargetSchema, partStrategies, sftpTargetSchema, strategiesFor } from '@/core/backups/types';
import type { ClickHouseConfig, NatsConfig, PostgresConfig, StackConfig } from '@/core/resources/kinds';
import { backupRunsPage } from '@/services/backups/history';
import { listCredentials } from '@/services/credentials/repo';
import { prisma } from '@/services/db/client';
import type { ResourceRecord } from '@/services/resources/repo';
import { listResources } from '@/services/resources/repo';
import type { BackupScreenData } from './components/backups-screen';
import type { BackupPart, BackupResourceOption, BackupTargetRow } from './components/policy-dialog';

function targetRow(target: { id: string; kind: string; name: string; config: unknown }): BackupTargetRow {
  const kind = target.kind as TargetKind;
  const row = { id: target.id, kind, name: target.name };
  if (kind === 'gcs') {
    const config = gcsTargetSchema.safeParse(target.config);
    return config.success ? { ...row, summary: `gs://${config.data.bucket}/${config.data.prefix}`, encrypted: config.data.encrypt } : { ...row, summary: '?', encrypted: false };
  }
  if (kind === 'sftp') {
    const config = sftpTargetSchema.safeParse(target.config);
    return config.success
      ? { ...row, summary: `sftp://${config.data.username}@${config.data.host}:${config.data.port}/${config.data.path.replace(/^\//, '')}`, encrypted: config.data.encrypt }
      : { ...row, summary: '?', encrypted: false };
  }
  const config = localTargetSchema.safeParse(target.config);
  return config.success ? { ...row, summary: config.data.path, encrypted: config.data.encrypt } : { ...row, summary: '?', encrypted: false };
}

function optionOf(resource: ResourceRecord, resources: ResourceRecord[]): BackupResourceOption {
  const byId = new Map(resources.map((item) => [item.id, item]));
  const subject = backupSubject(resource.kind, resource.config);
  const members = resources.filter((item) => item.clusterId === resource.id);
  const natsClient = (item: ResourceRecord) => item.kind === 'nats' && Boolean((item.config as NatsConfig).serverUrl);
  const cluster = resource.clusterId ? byId.get(resource.clusterId) : undefined;
  const stack = resource.kind === 'stack' ? resource : byId.get(resource.stackId ?? cluster?.stackId ?? '');
  const partOf = (item: ResourceRecord): BackupPart => ({ id: item.id, name: item.name, kind: item.kind, strategies: partStrategies(backupSubject(item.kind, item.config), true) });
  const parts =
    resource.kind === 'stack'
      ? resources
          .filter((item) => item.stackId === resource.id)
          .flatMap((item) => {
            const part = partOf(item);
            return item.kind === 'cluster' && !part.strategies.length ? resources.filter((member) => member.clusterId === item.id).map(partOf) : [part];
          })
      : [];
  return {
    id: resource.id,
    name: resource.name,
    kind: resource.kind,
    memberKind: subject.memberKind,
    strategies: strategiesFor(subject),
    hasClient: natsClient(resource) || members.some(natsClient),
    gce: subject.gce,
    database: resource.kind === 'clickhouse' ? (resource.config as ClickHouseConfig).database : resource.kind === 'postgres' ? (resource.config as PostgresConfig).database : '',
    groupName: resource.kind === 'stack' ? null : (cluster?.name ?? stack?.name ?? null),
    product: stack ? (stack.config as StackConfig).template : null,
    parts,
  };
}

export async function backupsData(projectId: string, wanted: { resourceId?: string | null; policyId?: string | null }): Promise<BackupScreenData> {
  const [targets, policies, resources, credentials, successes] = await Promise.all([
    prisma.backupTarget.findMany({ where: { projectId }, orderBy: { createdAt: 'asc' } }),
    prisma.backupPolicy.findMany({
      where: { projectId },
      orderBy: { createdAt: 'asc' },
      include: { resource: { select: { name: true } }, target: { select: { name: true } }, runs: { orderBy: { startedAt: 'desc' }, take: 1, select: { status: true } } },
    }),
    listResources(projectId),
    listCredentials(projectId),
    prisma.backupRun.groupBy({ by: ['policyId'], where: { projectId, status: 'SUCCEEDED' }, _max: { startedAt: true } }),
  ]);
  const now = Date.now();
  const lastSuccess = new Map(successes.map((row) => [row.policyId, row._max.startedAt?.getTime() ?? null]));
  const targetName = new Map(targets.map((target) => [target.id, target.name]));
  const only = resources.find((resource) => resource.id === wanted.resourceId) ?? null;
  const scope = only ? backupScope(only.id, resources) : null;
  const shown = scope ? policiesIn(scope, policies, resources) : policies;
  const runFilter = shown.find((policy) => policy.id === wanted.policyId)?.id ?? null;
  const coverage = coverageOf(
    resources,
    policies.map((policy) => ({ id: policy.id, name: policy.name, resourceId: policy.resourceId, strategy: policy.strategy, options: policy.options, enabled: policy.enabled, everyMinutes: policy.everyMinutes, createdAt: policy.createdAt.getTime(), lastSuccess: lastSuccess.get(policy.id) ?? null })),
    now,
  );
  return {
    targets: targets.map(targetRow),
    policies: shown.map((policy) => {
      const options = (policy.options ?? {}) as { retention?: RetentionRule; copyTargetIds?: string[] };
      return {
        id: policy.id,
        name: policy.name,
        resourceId: policy.resourceId,
        resourceName: policy.resource.name,
        strategy: policy.strategy as BackupStrategy,
        targetId: policy.targetId,
        targetName: policy.target?.name ?? null,
        options: options as Record<string, unknown>,
        everyMinutes: policy.everyMinutes,
        retain: policy.retain,
        retention: options.retention ?? null,
        copies: (options.copyTargetIds ?? []).map((id) => targetName.get(id) ?? '?'),
        overdue: policy.enabled && backupOverdue(lastSuccess.get(policy.id) ?? null, policy.createdAt.getTime(), policy.everyMinutes, now),
        enabled: policy.enabled,
        lastRunAt: policy.lastRunAt?.getTime() ?? null,
        lastStatus: policy.runs[0]?.status ?? null,
      };
    }),
    runs: await backupRunsPage(projectId, { policyId: runFilter, policyIds: scope ? shown.map((policy) => policy.id) : null }),
    runFilter,
    resources: resources.map((resource) => optionOf(resource, resources)),
    coverage: scope ? coverage.filter((row) => scope.has(row.id)) : coverage,
    resourceFilter: only ? { id: only.id, name: only.name } : null,
    credentials: credentials.map((item) => ({ id: item.id, name: item.name })),
  };
}
