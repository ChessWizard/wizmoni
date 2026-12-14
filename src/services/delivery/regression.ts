import { Prisma } from '@prisma/client';
import type { CheckStatus, WatchResult } from '@/core/delivery/regression';
import { WATCH_HORIZON_MS, WATCH_SETTLE_MS, WATCH_WINDOW_MS, changeText, checkStatus, compareWindow, splitWindow, watchedKeys } from '@/core/delivery/regression';
import { prisma } from '@/services/db/client';
import { latestKeys, readWindow } from '@/services/metrics/store';
import { notify } from '@/services/notifications/notify';

export async function measureDeploy(resourceId: string, deployAt: number, now = Date.now()): Promise<WatchResult[]> {
  const watched = watchedKeys(await latestKeys(resourceId, now));
  if (!watched.length) return [];
  const end = deployAt + WATCH_SETTLE_MS + WATCH_WINDOW_MS;
  const read = await readWindow(
    resourceId,
    watched.map((entry) => entry.key),
    { from: deployAt - WATCH_WINDOW_MS, to: end, tier: 'raw', bucketSec: 60 },
  );
  const before: Record<string, number[]> = {};
  const after: Record<string, number[]> = {};
  for (const { key } of watched) {
    const split = splitWindow(read.series[key] ?? [], deployAt);
    before[key] = split.before;
    after[key] = split.after;
  }
  return compareWindow(watched, before, after);
}

let ticking = false;

export async function regressionTick(now = Date.now()): Promise<number> {
  if (ticking) return 0;
  ticking = true;
  let done = 0;
  try {
    const deploys = await prisma.deployMarker.findMany({
      where: { resourceId: { not: null }, check: null, at: { gte: new Date(now - WATCH_HORIZON_MS), lte: new Date(now - WATCH_SETTLE_MS - WATCH_WINDOW_MS) } },
      orderBy: { at: 'asc' },
      take: 10,
      include: { resource: { select: { id: true, name: true } }, project: { select: { slug: true } } },
    });
    for (const deploy of deploys) {
      if (!deploy.resource) continue;
      const at = deploy.at.getTime();
      const later = await prisma.deployMarker.findFirst({
        where: { resourceId: deploy.resource.id, id: { not: deploy.id }, at: { gt: deploy.at, lt: new Date(at + WATCH_SETTLE_MS + WATCH_WINDOW_MS) } },
        select: { id: true },
      });
      let status: CheckStatus = 'superseded';
      let results: WatchResult[] = [];
      if (!later) {
        try {
          results = await measureDeploy(deploy.resource.id, at, now);
        } catch {
          continue;
        }
        status = checkStatus(results);
      }
      try {
        await prisma.deployCheck.create({
          data: { projectId: deploy.projectId, deployId: deploy.id, resourceId: deploy.resource.id, status, windowMin: WATCH_WINDOW_MS / 60_000, results: results as unknown as Prisma.InputJsonValue },
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') continue;
        throw error;
      }
      done += 1;
      if (status === 'regressed') {
        const worse = results.filter((result) => result.regressed);
        await notify({
          projectId: deploy.projectId,
          kind: 'delivery.regression',
          severity: 'WARN',
          titleKey: 'notif.delivery.regression.title',
          bodyKey: 'notif.delivery.regression.body',
          params: { resource: deploy.resource.name, revision: (deploy.revision ?? deploy.version ?? deploy.source).slice(0, 12), changes: worse.slice(0, 4).map(changeText).join(', '), minutes: WATCH_WINDOW_MS / 60_000 },
          link: `/p/${deploy.project.slug}/delivery?deploy=${deploy.id}`,
        }).catch(() => undefined);
      }
    }
  } finally {
    ticking = false;
  }
  return done;
}

export interface CheckView {
  id: string;
  deployId: string;
  resourceId: string;
  resource: string;
  at: number;
  checkedAt: number;
  source: string;
  revision: string | null;
  description: string | null;
  link: string | null;
  author: string | null;
  pipelineRunId: string | null;
  status: CheckStatus;
  results: WatchResult[];
}

export interface WatchView {
  pending: { deployId: string; resource: string; at: number; dueAt: number }[];
  checks: CheckView[];
  counts: Record<CheckStatus, number>;
}

export async function regressionWatch(projectId: string, days = 7, now = Date.now()): Promise<WatchView> {
  const since = new Date(now - days * 86_400_000);
  const [pending, rows] = await Promise.all([
    prisma.deployMarker.findMany({
      where: { projectId, resourceId: { not: null }, check: null, at: { gte: new Date(now - WATCH_HORIZON_MS) } },
      orderBy: { at: 'desc' },
      take: 20,
      select: { id: true, at: true, resource: { select: { name: true } } },
    }),
    prisma.deployCheck.findMany({
      where: { projectId, checkedAt: { gte: since } },
      orderBy: { checkedAt: 'desc' },
      take: 60,
      include: { deploy: true, resource: { select: { name: true } } },
    }),
  ]);
  const counts: Record<CheckStatus, number> = { ok: 0, regressed: 0, nodata: 0, superseded: 0 };
  const checks = rows.map((row) => {
    const status = (['ok', 'regressed', 'nodata', 'superseded'].includes(row.status) ? row.status : 'nodata') as CheckStatus;
    counts[status] += 1;
    return {
      id: row.id,
      deployId: row.deployId,
      resourceId: row.resourceId,
      resource: row.resource.name,
      at: row.deploy.at.getTime(),
      checkedAt: row.checkedAt.getTime(),
      source: row.deploy.source,
      revision: row.deploy.revision ?? row.deploy.version ?? null,
      description: row.deploy.description,
      link: row.deploy.link,
      author: row.deploy.author,
      pipelineRunId: row.deploy.pipelineRunId,
      status,
      results: Array.isArray(row.results) ? (row.results as unknown as WatchResult[]) : [],
    };
  });
  return {
    pending: pending.map((row) => ({ deployId: row.id, resource: row.resource?.name ?? '', at: row.at.getTime(), dueAt: row.at.getTime() + WATCH_SETTLE_MS + WATCH_WINDOW_MS })),
    checks,
    counts,
  };
}
