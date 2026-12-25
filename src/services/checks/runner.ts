import type { SyntheticCheck } from '@prisma/client';
import type { CheckConfig, CheckResult } from '@/core/checks/model';
import { MAX_RUNS_KEPT, checkDue, checkTarget, nextFailures, parseCheckConfig, summarise } from '@/core/checks/model';
import type { CheckKind } from '@/core/checks/model';
import { checkSeries } from '@/core/observe/rules';
import { decryptJson } from '@/services/auth/crypto';
import { prisma } from '@/services/db/client';
import { reconcileScope } from '@/services/insights/findings';
import { accessGap, classifyFailure, networkish } from '@/core/insights/reach';
import { currentOutage } from '@/services/collectors/reach';
import { writeFrame } from '@/services/metrics/store';
import { inProject } from '@/services/remote/context';
import { executeCheck } from './execute';

const CONCURRENCY = 6;
const running = new Set<string>();

function log(message: string, error: unknown): void {
  console.error(`[wizmoni] ${message}`, error instanceof Error ? error.message : error);
}

export function checkConfigOf(row: Pick<SyntheticCheck, 'kind' | 'config'>): CheckConfig | null {
  const parsed = parseCheckConfig(row.kind as CheckKind, row.config);
  return parsed.ok ? parsed.value : null;
}

export function checkSecretsOf(row: Pick<SyntheticCheck, 'secret'>): Record<string, string> {
  return decryptJson<Record<string, string>>(row.secret) ?? {};
}

export async function executeRow(row: Pick<SyntheticCheck, 'kind' | 'config' | 'secret' | 'timeoutMs'>): Promise<CheckResult> {
  const config = checkConfigOf(row);
  if (!config) {
    return summarise(Date.now(), [{ name: 'config', target: '', ok: false, latencyMs: null, status: null, error: 'The check settings cannot be read.', assertions: [], extracted: [] }]);
  }
  let secrets: Record<string, string>;
  try {
    secrets = checkSecretsOf(row);
  } catch {
    return summarise(Date.now(), [{ name: 'secrets', target: '', ok: false, latencyMs: null, status: null, error: 'The check secrets cannot be read. Was AUTH_SECRET changed?', assertions: [], extracted: [] }]);
  }
  return executeCheck(config, secrets, row.timeoutMs);
}

async function prune(checkId: string): Promise<void> {
  const stale = await prisma.checkRun.findMany({ where: { checkId }, orderBy: { at: 'desc' }, skip: MAX_RUNS_KEPT, select: { id: true } });
  if (stale.length) await prisma.checkRun.deleteMany({ where: { id: { in: stale.map((run) => run.id) } } });
}

export async function recordResult(row: SyntheticCheck, result: CheckResult): Promise<number> {
  if (!result.ok && accessGap(classifyFailure(result.error))) {
    await prisma.syntheticCheck.update({ where: { id: row.id }, data: { lastRunAt: new Date(result.at), lastOk: null, lastLatencyMs: null, lastError: result.error, lastResult: result as unknown as object } });
    return row.failures;
  }
  await writeFrame(checkSeries(row.id), result.at, { up: result.ok ? 1 : 0, ...(result.latencyMs !== null ? { ms: result.latencyMs } : {}) }).catch((error) => log('check metrics were not stored', error));
  const failures = nextFailures(row.failures, result.ok);
  const changed = row.lastOk === null || row.lastOk !== result.ok;
  await prisma.syntheticCheck.update({
    where: { id: row.id },
    data: { lastRunAt: new Date(result.at), lastOk: result.ok, lastLatencyMs: result.latencyMs, lastError: result.error, lastResult: result as unknown as object, failures },
  });
  if (!result.ok || changed) {
    await prisma.checkRun.create({ data: { checkId: row.id, at: new Date(result.at), ok: result.ok, latencyMs: result.latencyMs, error: result.error, result: result as unknown as object } });
    if (Math.random() < 0.1) await prune(row.id).catch((error) => log('check run pruning failed', error));
  }
  const [project, resource] = await Promise.all([
    prisma.project.findUnique({ where: { id: row.projectId }, select: { slug: true } }),
    row.resourceId ? prisma.resource.findUnique({ where: { id: row.resourceId }, select: { name: true } }) : Promise.resolve(null),
  ]);
  if (project) {
    const failure = result.ok ? null : classifyFailure(result.error);
    const outage = failure !== null && networkish(failure) ? currentOutage(result.at) : null;
    const hits =
      failures >= row.failAfter
        ? [
            {
              ruleKey: 'check.failing',
              subject: row.id,
              severity: outage ? ('INFO' as const) : row.severity,
              params: { check: row.name, failures, error: result.error ?? '', cause: `msg:reach.cause.${failure ?? 'other'}` },
              evidence: { outage, target: checkTarget(row.kind as CheckKind, row.config), steps: result.steps.map((step) => ({ name: step.name, ok: step.ok, status: step.status, latencyMs: step.latencyMs, error: step.error })) },
            },
          ]
        : [];
    await reconcileScope({ projectId: row.projectId, projectSlug: project.slug, source: 'check', scopeKey: checkSeries(row.id), resourceId: row.resourceId, resourceName: resource?.name ?? row.name, hits });
  }
  return failures;
}

export async function runCheck(row: SyntheticCheck): Promise<CheckResult> {
  const result = await inProject(row.projectId, () => executeRow(row));
  await recordResult(row, result);
  return result;
}

export async function checkTick(now = Date.now()): Promise<void> {
  if (running.size >= CONCURRENCY) return;
  const rows = await prisma.syntheticCheck.findMany({ where: { enabled: true }, orderBy: { lastRunAt: { sort: 'asc', nulls: 'first' } } });
  for (const row of rows) {
    if (running.size >= CONCURRENCY) break;
    if (running.has(row.id) || !checkDue(row.lastRunAt?.getTime() ?? null, row.intervalSec, now)) continue;
    running.add(row.id);
    void runCheck(row)
      .catch((error) => log(`check ${row.name} failed to run`, error))
      .finally(() => running.delete(row.id));
  }
}

export function checkRunning(id: string): boolean {
  return running.has(id);
}
