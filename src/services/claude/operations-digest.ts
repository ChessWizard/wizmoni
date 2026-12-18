import { prisma } from '@/services/db/client';

const DAY = 86_400_000;
const FAILED = ['failure', 'timed_out', 'startup_failure'];

export async function operationsDigest(projectId: string, now = Date.now()) {
  const week = new Date(now - 7 * DAY);
  const monthStart = new Date(Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), 1));
  const [runs, failed, tests, costs, dashboards] = await Promise.all([
    prisma.pipelineRun.findMany({ where: { projectId, startedAt: { gte: week } }, select: { conclusion: true, status: true, deployedAt: true } }),
    prisma.pipelineRun.findMany({ where: { projectId, conclusion: { in: FAILED } }, orderBy: { startedAt: { sort: 'desc', nulls: 'last' } }, take: 5, select: { id: true, workflow: true, number: true, branch: true, startedAt: true, repository: { select: { owner: true, name: true } } } }),
    prisma.testRun.findMany({ where: { projectId }, orderBy: { startedAt: 'desc' }, take: 5, select: { name: true, type: true, status: true, verdict: true, startedAt: true } }),
    prisma.costLine.groupBy({ by: ['currency'], where: { projectId, day: { gte: monthStart } }, _sum: { cost: true, credits: true } }),
    prisma.dashboard.findMany({ where: { projectId }, orderBy: { name: 'asc' }, take: 30, select: { name: true } }),
  ]);
  const diagnoses = failed.length
    ? await prisma.analysis.findMany({ where: { projectId, kind: 'run', status: 'SUCCEEDED', OR: failed.map((run) => ({ input: { path: ['runId'], equals: run.id } })) }, orderBy: { createdAt: 'desc' }, select: { summary: true, input: true } })
    : [];
  const diagnosisOf = new Map<string, string>();
  for (const row of diagnoses) {
    const runId = row.input && typeof row.input === 'object' && 'runId' in row.input ? String((row.input as { runId: unknown }).runId) : null;
    if (runId && row.summary && !diagnosisOf.has(runId)) diagnosisOf.set(runId, row.summary);
  }
  const finished = runs.filter((run) => run.status === 'completed');
  return {
    delivery: runs.length || failed.length
      ? {
          lastSevenDays: { runs: runs.length, succeeded: finished.filter((run) => run.conclusion === 'success').length, failed: finished.filter((run) => FAILED.includes(run.conclusion ?? '')).length, deploys: runs.filter((run) => run.deployedAt).length, active: runs.length - finished.length },
          recentFailures: failed.map((run) => ({ repository: `${run.repository.owner}/${run.repository.name}`, workflow: run.workflow, number: run.number, branch: run.branch, at: run.startedAt?.toISOString() ?? null, diagnosis: diagnosisOf.get(run.id) ?? null })),
        }
      : null,
    tests: tests.length ? tests.map((run) => ({ name: run.name, type: run.type, status: run.status, verdict: run.verdict, at: run.startedAt.toISOString() })) : null,
    costs: costs.length ? { monthToDate: costs.map((row) => ({ currency: row.currency, net: Math.round(((row._sum.cost ?? 0) + (row._sum.credits ?? 0)) * 100) / 100 })) } : null,
    dashboards: dashboards.length ? dashboards.map((row) => row.name) : null,
  };
}
