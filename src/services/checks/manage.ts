import type { SyntheticCheck } from '@prisma/client';
import type { CheckInput, CheckResult } from '@/core/checks/model';
import { checkTarget, parseCheckConfig, secretNamesUsed } from '@/core/checks/model';
import type { CheckKind } from '@/core/checks/model';
import { checkSeries } from '@/core/observe/rules';
import { encryptJson } from '@/services/auth/crypto';
import { prisma } from '@/services/db/client';
import { clearScope } from '@/services/insights/findings';
import { deleteResourceMetrics, readWindow } from '@/services/metrics/store';
import { foreignAddress } from '@/services/remote/addresses';
import { executeCheck } from './execute';
import { checkSecretsOf, runCheck } from './runner';

export class CheckError extends Error {}

async function resourceInProject(projectId: string, resourceId: string | null): Promise<void> {
  if (!resourceId) return;
  const found = await prisma.resource.findFirst({ where: { id: resourceId, projectId }, select: { id: true } });
  if (!found) throw new CheckError('check.error.resource');
}

function mergeSecrets(existing: Record<string, string>, input: CheckInput['secrets']): Record<string, string> {
  const out: Record<string, string> = {};
  for (const item of input) {
    if (item.value !== '') out[item.name] = item.value;
    else if (existing[item.name] !== undefined) out[item.name] = existing[item.name];
  }
  return out;
}

function prepared(input: CheckInput, existing: Record<string, string>): { config: object; secrets: Record<string, string> } {
  const parsed = parseCheckConfig(input.kind, input.config);
  if (!parsed.ok) throw new CheckError(parsed.error);
  const secrets = mergeSecrets(existing, input.secrets);
  if (secretNamesUsed(parsed.value).some((name) => secrets[name] === undefined)) throw new CheckError('check.error.secretMissing');
  return { config: parsed.value.config, secrets };
}

async function scopeContext(row: SyntheticCheck): Promise<{ projectSlug: string; resourceName: string }> {
  const [project, resource] = await Promise.all([
    prisma.project.findUnique({ where: { id: row.projectId }, select: { slug: true } }),
    row.resourceId ? prisma.resource.findUnique({ where: { id: row.resourceId }, select: { name: true } }) : Promise.resolve(null),
  ]);
  return { projectSlug: project?.slug ?? '', resourceName: resource?.name ?? row.name };
}

export async function clearCheckFindings(row: SyntheticCheck): Promise<void> {
  const context = await scopeContext(row);
  await clearScope({ projectId: row.projectId, ...context, source: 'check', scopeKey: checkSeries(row.id), resourceId: row.resourceId });
}

export async function saveCheck(projectId: string, id: string | null, input: CheckInput): Promise<SyntheticCheck> {
  await resourceInProject(projectId, input.resourceId);
  const current = id ? await prisma.syntheticCheck.findFirst({ where: { id, projectId } }) : null;
  if (id && !current) throw new CheckError('check.error.missing');
  let existingSecrets: Record<string, string> = {};
  if (current) {
    try {
      existingSecrets = checkSecretsOf(current);
    } catch {
      existingSecrets = {};
    }
  }
  const { config, secrets } = prepared(input, existingSecrets);
  if (await foreignAddress(projectId, config)) throw new CheckError('remote.error.otherProject');
  const data = {
    name: input.name,
    resourceId: input.resourceId,
    kind: input.kind,
    config,
    secret: Object.keys(secrets).length ? encryptJson(secrets) : null,
    intervalSec: input.intervalSec,
    timeoutMs: input.timeoutMs,
    failAfter: input.failAfter,
    severity: input.severity,
    enabled: input.enabled,
  };
  if (!current) return prisma.syntheticCheck.create({ data: { ...data, projectId } });
  const reshaped = current.kind !== input.kind || JSON.stringify(current.config) !== JSON.stringify(config);
  const saved = await prisma.syntheticCheck.update({ where: { id: current.id }, data: { ...data, ...(reshaped ? { failures: 0, lastOk: null } : {}) } });
  if (!input.enabled || reshaped || current.resourceId !== input.resourceId) await clearCheckFindings(current);
  return saved;
}

export async function testCheck(projectId: string, id: string | null, input: CheckInput): Promise<CheckResult> {
  const current = id ? await prisma.syntheticCheck.findFirst({ where: { id, projectId } }) : null;
  let existingSecrets: Record<string, string> = {};
  if (current) {
    try {
      existingSecrets = checkSecretsOf(current);
    } catch {
      existingSecrets = {};
    }
  }
  const { secrets } = prepared(input, existingSecrets);
  const parsed = parseCheckConfig(input.kind, input.config);
  if (!parsed.ok) throw new CheckError(parsed.error);
  return executeCheck(parsed.value, secrets, input.timeoutMs);
}

export async function runCheckNow(projectId: string, id: string): Promise<CheckResult> {
  const row = await prisma.syntheticCheck.findFirst({ where: { id, projectId } });
  if (!row) throw new CheckError('check.error.missing');
  return runCheck(row);
}

export async function setCheckEnabled(projectId: string, id: string, enabled: boolean): Promise<SyntheticCheck> {
  const row = await prisma.syntheticCheck.findFirst({ where: { id, projectId } });
  if (!row) throw new CheckError('check.error.missing');
  const saved = await prisma.syntheticCheck.update({ where: { id }, data: { enabled, ...(enabled ? {} : { failures: 0 }) } });
  if (!enabled) await clearCheckFindings(row);
  return saved;
}

export async function deleteCheck(projectId: string, id: string): Promise<SyntheticCheck> {
  const row = await prisma.syntheticCheck.findFirst({ where: { id, projectId } });
  if (!row) throw new CheckError('check.error.missing');
  const inUse = await prisma.slo.findMany({ where: { projectId }, select: { indicator: true } });
  if (inUse.some((slo) => (slo.indicator as { kind?: string; checkId?: string } | null)?.checkId === id)) throw new CheckError('check.error.inUse');
  await clearCheckFindings(row);
  await prisma.syntheticCheck.delete({ where: { id } });
  await deleteResourceMetrics([checkSeries(id)]).catch(() => undefined);
  return row;
}

export interface CheckRow {
  id: string;
  name: string;
  kind: CheckKind;
  target: string;
  resourceId: string | null;
  resourceName: string | null;
  intervalSec: number;
  timeoutMs: number;
  failAfter: number;
  severity: 'WARN' | 'CRIT';
  enabled: boolean;
  failures: number;
  lastRunAt: number | null;
  lastOk: boolean | null;
  lastLatencyMs: number | null;
  lastError: string | null;
  config: unknown;
  secretNames: string[];
  uptime24h: number | null;
}

async function uptime(id: string, now: number): Promise<number | null> {
  const read = await readWindow(checkSeries(id), ['up'], { from: now - 86_400_000, to: now, tier: '1m', bucketSec: 3600 }).catch(() => null);
  const points = read?.series.up ?? [];
  if (!points.length) return null;
  return points.reduce((sum, point) => sum + point.avg, 0) / points.length;
}

export async function checkRows(projectId: string, now = Date.now()): Promise<CheckRow[]> {
  const rows = await prisma.syntheticCheck.findMany({ where: { projectId }, include: { resource: { select: { name: true } } }, orderBy: { name: 'asc' } });
  return Promise.all(
    rows.map(async (row) => {
      let secretNames: string[] = [];
      try {
        secretNames = Object.keys(checkSecretsOf(row));
      } catch {
        secretNames = [];
      }
      return {
        id: row.id,
        name: row.name,
        kind: row.kind as CheckKind,
        target: checkTarget(row.kind as CheckKind, row.config),
        resourceId: row.resourceId,
        resourceName: row.resource?.name ?? null,
        intervalSec: row.intervalSec,
        timeoutMs: row.timeoutMs,
        failAfter: row.failAfter,
        severity: row.severity === 'WARN' ? 'WARN' : 'CRIT',
        enabled: row.enabled,
        failures: row.failures,
        lastRunAt: row.lastRunAt?.getTime() ?? null,
        lastOk: row.lastOk,
        lastLatencyMs: row.lastLatencyMs,
        lastError: row.lastError,
        config: row.config,
        secretNames,
        uptime24h: await uptime(row.id, now),
      } satisfies CheckRow;
    }),
  );
}

export interface CheckDetail extends CheckRow {
  lastResult: CheckResult | null;
  runs: { id: string; at: number; ok: boolean; latencyMs: number | null; error: string | null; result: CheckResult }[];
  series: { at: number; up: number; ms: number | null }[];
  range: { from: number; to: number; bucketSec: number };
}

export async function checkDetail(projectId: string, id: string, hours: number, now = Date.now()): Promise<CheckDetail | null> {
  const rows = await checkRows(projectId, now);
  const row = rows.find((item) => item.id === id);
  if (!row) return null;
  const record = await prisma.syntheticCheck.findUnique({ where: { id }, select: { lastResult: true } });
  const runs = await prisma.checkRun.findMany({ where: { checkId: id }, orderBy: { at: 'desc' }, take: 50 });
  const span = hours * 3_600_000;
  const bucketSec = hours <= 6 ? 60 : hours <= 48 ? 300 : 3600;
  const tier = hours <= 6 ? 'raw' : hours <= 48 ? '1m' : '1h';
  const read = await readWindow(checkSeries(id), ['up', 'ms'], { from: now - span, to: now, tier, bucketSec }).catch(() => null);
  const ms = new Map((read?.series.ms ?? []).map((point) => [point.at, point.avg]));
  return {
    ...row,
    lastResult: (record?.lastResult as CheckResult | null) ?? null,
    runs: runs.map((run) => ({ id: run.id, at: run.at.getTime(), ok: run.ok, latencyMs: run.latencyMs, error: run.error, result: run.result as unknown as CheckResult })),
    series: (read?.series.up ?? []).map((point) => ({ at: point.at, up: point.avg, ms: ms.get(point.at) ?? null })),
    range: { from: now - span, to: now, bucketSec },
  };
}
