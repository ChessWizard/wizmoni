import { Prisma } from '@prisma/client';
import type { CheckStatus, Range, WatchConfig, WatchResult } from '@/core/delivery/regression';
import { WATCH_HORIZON_MS, changeText, checkStatus, compareWindow, confirmResults, effectiveRules, isCheckStatus, loadChangePct, loadKeys, pointsIn, watchConfig, watchWindows, watchedKeys } from '@/core/delivery/regression';
import { prisma } from '@/services/db/client';
import { latestKeys, readWindow } from '@/services/metrics/store';
import { notify } from '@/services/notifications/notify';
import { emitRegression } from './events';

function settingsObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export async function projectWatchConfig(projectId: string): Promise<WatchConfig> {
  const row = await prisma.project.findUnique({ where: { id: projectId }, select: { deliverySettings: true } });
  return watchConfig(settingsObject(row?.deliverySettings).regression);
}

export async function saveWatchConfig(projectId: string, config: WatchConfig): Promise<void> {
  const row = await prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { deliverySettings: true } });
  await prisma.project.update({ where: { id: projectId }, data: { deliverySettings: { ...settingsObject(row.deliverySettings), regression: config } as Prisma.InputJsonValue } });
}

export interface Measured {
  results: WatchResult[];
  loadChangePct: number | null;
}

export async function measureDeploy(resourceId: string, deployAt: number, config: WatchConfig, after: Range, now = Date.now()): Promise<Measured> {
  const keys = await latestKeys(resourceId, now);
  const watched = watchedKeys(keys, effectiveRules(config));
  if (!watched.length) return { results: [], loadChangePct: null };
  const loads = loadKeys(keys);
  const before = watchWindows(deployAt, config).before;
  const wanted = [...new Set([...watched.map((entry) => entry.key), ...loads])];
  const read = await readWindow(resourceId, wanted, { from: before.from, to: after.to, tier: 'raw', bucketSec: 60 });
  const was: Record<string, number[]> = {};
  const later: Record<string, number[]> = {};
  for (const key of wanted) {
    was[key] = pointsIn(read.series[key] ?? [], before);
    later[key] = pointsIn(read.series[key] ?? [], after);
  }
  const load = loadChangePct(was, later, loads);
  return { results: compareWindow(watched, was, later, { loadChangePct: load, loadTolerancePct: config.loadTolerancePct }), loadChangePct: load };
}

function parseResults(value: unknown): WatchResult[] {
  return Array.isArray(value) ? (value as WatchResult[]) : [];
}

async function laterDeploy(resourceId: string, deployId: string, at: Date, until: number): Promise<boolean> {
  const later = await prisma.deployMarker.findFirst({ where: { resourceId, id: { not: deployId }, at: { gt: at, lt: new Date(until) } }, select: { id: true } });
  return Boolean(later);
}

async function announce(check: { id: string; projectId: string; deployId: string; resourceId: string }, deploy: { revision: string | null; version: string | null; source: string }, resource: string, slug: string, results: WatchResult[], windowMin: number): Promise<void> {
  const worse = results.filter((result) => result.regressed);
  await notify({
    projectId: check.projectId,
    kind: 'delivery.regression',
    severity: 'WARN',
    titleKey: 'notif.delivery.regression.title',
    bodyKey: 'notif.delivery.regression.body',
    params: { resource, revision: (deploy.revision ?? deploy.version ?? deploy.source).slice(0, 12), changes: worse.slice(0, 4).map(changeText).join(', '), minutes: windowMin },
    link: `/p/${slug}/delivery?deploy=${check.deployId}`,
  }).catch(() => undefined);
  await emitRegression({ projectId: check.projectId, deployId: check.deployId, resourceId: check.resourceId, checkId: check.id });
}

let ticking = false;

export async function regressionTick(now = Date.now()): Promise<number> {
  if (ticking) return 0;
  ticking = true;
  let done = 0;
  const configs = new Map<string, WatchConfig>();
  const configOf = async (projectId: string): Promise<WatchConfig> => {
    const cached = configs.get(projectId);
    if (cached) return cached;
    const config = await projectWatchConfig(projectId);
    configs.set(projectId, config);
    return config;
  };
  try {
    const deploys = await prisma.deployMarker.findMany({
      where: { resourceId: { not: null }, check: null, at: { gte: new Date(now - WATCH_HORIZON_MS), lte: new Date(now - 10 * 60_000) } },
      orderBy: { at: 'asc' },
      take: 400,
      include: { resource: { select: { id: true, name: true } }, project: { select: { slug: true } } },
    });
    let measured = 0;
    for (const deploy of deploys) {
      if (measured >= 40) break;
      if (!deploy.resource) continue;
      const config = await configOf(deploy.projectId);
      if (!config.enabled) continue;
      const at = deploy.at.getTime();
      const windows = watchWindows(at, config);
      if (now < windows.after.to) continue;
      measured += 1;
      let status: CheckStatus = 'superseded';
      let results: WatchResult[] = [];
      let load: number | null = null;
      if (!(await laterDeploy(deploy.resource.id, deploy.id, deploy.at, windows.after.to))) {
        try {
          const measured = await measureDeploy(deploy.resource.id, at, config, windows.after, now);
          results = measured.results;
          load = measured.loadChangePct;
        } catch {
          continue;
        }
        status = checkStatus(results);
        if (status === 'regressed' && windows.confirm) status = 'suspect';
      }
      let created;
      try {
        created = await prisma.deployCheck.create({
          data: {
            projectId: deploy.projectId,
            deployId: deploy.id,
            resourceId: deploy.resource.id,
            status,
            windowMin: config.windowMin,
            settleMin: config.settleMin,
            loadChangePct: load,
            confirmAt: status === 'suspect' && windows.confirm ? new Date(windows.confirm.to) : null,
            results: results as unknown as Prisma.InputJsonValue,
          },
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') continue;
        throw error;
      }
      done += 1;
      if (status === 'regressed') await announce(created, deploy, deploy.resource.name, deploy.project.slug, results, config.windowMin);
    }
    const suspects = await prisma.deployCheck.findMany({
      where: { status: 'suspect', confirmAt: { lte: new Date(now) } },
      orderBy: { confirmAt: 'asc' },
      take: 20,
      include: { deploy: true, resource: { select: { name: true } }, project: { select: { slug: true } } },
    });
    for (const check of suspects) {
      if (!check.confirmAt) continue;
      const config = { ...(await configOf(check.projectId)), windowMin: check.windowMin, settleMin: check.settleMin };
      const confirm = { from: check.confirmAt.getTime() - check.windowMin * 60_000, to: check.confirmAt.getTime() };
      const first = parseResults(check.results);
      let status: CheckStatus = 'superseded';
      let results = first;
      if (!(await laterDeploy(check.resourceId, check.deployId, check.deploy.at, confirm.to))) {
        try {
          results = confirmResults(first, (await measureDeploy(check.resourceId, check.deploy.at.getTime(), config, confirm, now)).results);
        } catch {
          continue;
        }
        status = checkStatus(results);
      }
      const updated = await prisma.deployCheck.updateMany({
        where: { id: check.id, status: 'suspect' },
        data: { status, results: results as unknown as Prisma.InputJsonValue, initial: first as unknown as Prisma.InputJsonValue, checkedAt: new Date(now) },
      });
      if (!updated.count) continue;
      done += 1;
      if (status === 'regressed') await announce(check, check.deploy, check.resource.name, check.project.slug, results, check.windowMin);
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
  initial: WatchResult[] | null;
  windowMin: number;
  settleMin: number;
  loadChangePct: number | null;
  confirmAt: number | null;
}

export interface WatchView {
  projectId: string;
  config: WatchConfig;
  pending: { deployId: string; resource: string; at: number; dueAt: number }[];
  checks: CheckView[];
  counts: Record<CheckStatus, number>;
}

export async function regressionWatch(projectId: string, days = 7, now = Date.now()): Promise<WatchView> {
  const since = new Date(now - days * 86_400_000);
  const [config, pending, rows] = await Promise.all([
    projectWatchConfig(projectId),
    prisma.deployMarker.findMany({
      where: { projectId, resourceId: { not: null }, check: null, at: { gte: new Date(now - WATCH_HORIZON_MS) } },
      orderBy: { at: 'desc' },
      take: 20,
      select: { id: true, at: true, resource: { select: { name: true } } },
    }),
    prisma.deployCheck.findMany({
      where: { projectId, OR: [{ checkedAt: { gte: since } }, { status: 'suspect' }] },
      orderBy: { checkedAt: 'desc' },
      take: 60,
      include: { deploy: true, resource: { select: { name: true } } },
    }),
  ]);
  const counts: Record<CheckStatus, number> = { ok: 0, regressed: 0, nodata: 0, superseded: 0, suspect: 0, recovered: 0, inconclusive: 0 };
  const checks = rows.map((row): CheckView => {
    const status = isCheckStatus(row.status) ? row.status : 'nodata';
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
      results: parseResults(row.results),
      initial: row.initial ? parseResults(row.initial) : null,
      windowMin: row.windowMin,
      settleMin: row.settleMin,
      loadChangePct: row.loadChangePct,
      confirmAt: row.confirmAt?.getTime() ?? null,
    };
  });
  return {
    projectId,
    config,
    pending: config.enabled ? pending.map((row) => ({ deployId: row.id, resource: row.resource?.name ?? '', at: row.at.getTime(), dueAt: watchWindows(row.at.getTime(), config).after.to })) : [],
    checks,
    counts,
  };
}
