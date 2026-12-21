import { permits } from '@/core/auth/claims';
import type { BackupStrategy, RetentionRule, TargetKind } from '@/core/backups/types';
import { backupOverdue, backupSubject, gcsTargetSchema, localTargetSchema, sftpTargetSchema, strategiesFor } from '@/core/backups/types';
import type { ClickHouseConfig, PostgresConfig, NatsConfig } from '@/core/resources/kinds';
import { requireUser } from '@/services/auth/guard';
import { backupRunsPage } from '@/services/backups/history';
import { listCredentials } from '@/services/credentials/repo';
import { prisma } from '@/services/db/client';
import type { ResourceRecord } from '@/services/resources/repo';
import { listResources } from '@/services/resources/repo';
import { BackupsScreen } from '@/features/backups/components/backups-screen';
import { loadProjectArea } from '@/features/projects/load';

function checkedAt(): number {
  return Date.now();
}

export default async function BackupsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ policy?: string }> }) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const [, project] = await Promise.all([requireUser(), loadProjectArea(slug, 'backups')]);
  const [targets, policies, resources, credentials] = await Promise.all([
    prisma.backupTarget.findMany({ where: { projectId: project.id }, orderBy: { createdAt: 'asc' } }),
    prisma.backupPolicy.findMany({
      where: { projectId: project.id },
      orderBy: { createdAt: 'asc' },
      include: {
        resource: { select: { name: true } },
        target: { select: { name: true } },
        runs: { orderBy: { startedAt: 'desc' }, take: 1, select: { status: true } },
      },
    }),
    listResources(project.id),
    listCredentials(project.id),
  ]);
  const runFilter = policies.find((policy) => policy.id === query.policy)?.id ?? null;
  const runs = await backupRunsPage(project.id, { policyId: runFilter });
  const lastSuccess = new Map(
    (
      await prisma.backupRun.groupBy({ by: ['policyId'], where: { projectId: project.id, status: 'SUCCEEDED' }, _max: { startedAt: true } })
    ).map((row) => [row.policyId, row._max.startedAt?.getTime() ?? null]),
  );
  const targetName = new Map(targets.map((target) => [target.id, target.name]));
  const now = checkedAt();
  return (
    <BackupsScreen
      key={runFilter ?? 'all'}
      project={{ id: project.id, slug: project.slug }}
      canOperate={permits(project.access, 'backups', 'operate')}
      canConfigure={permits(project.access, 'backups', 'configure')}
      credentials={credentials.map((item) => ({ id: item.id, name: item.name }))}
      targets={targets.map((target) => {
        const kind = target.kind as TargetKind;
        let summary = '?';
        let encrypted = false;
        if (kind === 'gcs') {
          const config = gcsTargetSchema.safeParse(target.config);
          if (config.success) {
            summary = `gs://${config.data.bucket}/${config.data.prefix}`;
            encrypted = config.data.encrypt;
          }
        } else if (kind === 'sftp') {
          const config = sftpTargetSchema.safeParse(target.config);
          if (config.success) {
            summary = `sftp://${config.data.username}@${config.data.host}:${config.data.port}/${config.data.path.replace(/^\//, '')}`;
            encrypted = config.data.encrypt;
          }
        } else {
          const config = localTargetSchema.safeParse(target.config);
          if (config.success) {
            summary = config.data.path;
            encrypted = config.data.encrypt;
          }
        }
        return { id: target.id, kind, name: target.name, summary, encrypted };
      })}
      policies={policies.map((policy) => ({
        id: policy.id,
        name: policy.name,
        resourceName: policy.resource.name,
        strategy: policy.strategy as BackupStrategy,
        targetName: policy.target?.name ?? null,
        everyMinutes: policy.everyMinutes,
        retain: policy.retain,
        retention: ((policy.options ?? {}) as { retention?: RetentionRule }).retention ?? null,
        copies: (((policy.options ?? {}) as { copyTargetIds?: string[] }).copyTargetIds ?? []).map((id) => targetName.get(id) ?? '?'),
        overdue: policy.enabled && backupOverdue(lastSuccess.get(policy.id) ?? null, policy.createdAt.getTime(), policy.everyMinutes, now),
        enabled: policy.enabled,
        lastRunAt: policy.lastRunAt?.getTime() ?? null,
        lastStatus: policy.runs[0]?.status ?? null,
      }))}
      runs={runs}
      runFilter={runFilter}
      resources={resources.map((resource) => {
        const subject = backupSubject(resource.kind, resource.config);
        const members = resources.filter((item) => item.clusterId === resource.id);
        const natsClient = (item: ResourceRecord) => item.kind === 'nats' && Boolean((item.config as NatsConfig).serverUrl);
        return {
          id: resource.id,
          name: resource.name,
          kind: resource.kind,
          memberKind: subject.memberKind,
          strategies: strategiesFor(subject),
          hasClient: natsClient(resource) || members.some(natsClient),
          gce: subject.gce,
          database: resource.kind === 'clickhouse' ? (resource.config as ClickHouseConfig).database : resource.kind === 'postgres' ? (resource.config as PostgresConfig).database : '',
          clusterName: resource.clusterId ? (resources.find((item) => item.id === resource.clusterId)?.name ?? null) : null,
        };
      })}
    />
  );
}
