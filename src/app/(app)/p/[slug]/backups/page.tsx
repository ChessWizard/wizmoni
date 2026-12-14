import { can } from '@/core/auth/roles';
import type { BackupStrategy, RetentionRule, TargetKind } from '@/core/backups/types';
import { backupOverdue, backupSubject, gcsTargetSchema, localTargetSchema, sftpTargetSchema, strategiesFor } from '@/core/backups/types';
import type { ClickHouseConfig, PostgresConfig, NatsConfig } from '@/core/resources/kinds';
import { requireUser } from '@/services/auth/guard';
import { listCredentials } from '@/services/credentials/repo';
import { prisma } from '@/services/db/client';
import type { ResourceRecord } from '@/services/resources/repo';
import { listResources } from '@/services/resources/repo';
import type { BackupRunRow } from '@/features/backups/components/backups-screen';
import { BackupsScreen } from '@/features/backups/components/backups-screen';
import { loadProject } from '@/features/projects/load';

function checkedAt(): number {
  return Date.now();
}

export default async function BackupsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [, project] = await Promise.all([requireUser(), loadProject(slug)]);
  const [targets, policies, runs, resources, credentials] = await Promise.all([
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
    prisma.backupRun.findMany({ where: { projectId: project.id }, orderBy: { startedAt: 'desc' }, take: 40, include: { policy: { select: { name: true } } } }),
    listResources(project.id),
    listCredentials(project.id),
  ]);
  const lastSuccess = new Map(
    (
      await prisma.backupRun.groupBy({ by: ['policyId'], where: { projectId: project.id, status: 'SUCCEEDED' }, _max: { startedAt: true } })
    ).map((row) => [row.policyId, row._max.startedAt?.getTime() ?? null]),
  );
  const targetName = new Map(targets.map((target) => [target.id, target.name]));
  const now = checkedAt();
  return (
    <BackupsScreen
      project={{ id: project.id, slug: project.slug }}
      canOperate={can(project.role, 'operate')}
      canConfigure={can(project.role, 'configure')}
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
      runs={runs.map(
        (run): BackupRunRow => ({
          id: run.id,
          policyName: run.policy.name,
          trigger: run.trigger,
          status: run.status,
          startedAt: run.startedAt.getTime(),
          finishedAt: run.finishedAt?.getTime() ?? null,
          bytes: run.bytes === null ? null : Number(run.bytes),
          location: run.location,
          error: run.error,
          items: (run.items ?? []) as BackupRunRow['items'],
          destinations: (Array.isArray(run.destinations) ? (run.destinations as { name: string; kind: string; location: string; verified: boolean; manifest?: { encrypted?: boolean } }[]) : []).map((destination) => ({
            name: destination.name,
            kind: destination.kind,
            location: destination.location,
            verified: destination.verified,
            encrypted: Boolean(destination.manifest?.encrypted),
          })),
        }),
      )}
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
