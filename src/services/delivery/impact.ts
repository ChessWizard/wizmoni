import { Prisma } from '@prisma/client';
import type { Attempt, TriedAttempt } from '@/core/claude/attempts';
import { failureReason, nextAttempt, saidInstead, StructuredFailure } from '@/core/claude/attempts';
import type { OutputLanguage } from '@/core/claude/prompts';
import { resolveChoice } from '@/core/claude/processes';
import { analysisEngine, languageOf } from '@/core/claude/scopes';
import type { ImpactEndpoint, ImpactResult, ImpactTarget } from '@/core/delivery/impact';
import { PULL_IMPACT_JSON_SCHEMA, PULL_IMPACT_JSON_SHAPE, diffBlock, endpointsBlock, filesBlock, impactInstruction, impactOf, impactReport, loadBlock, pullBlock, pullImpactSchema, targetsBlock } from '@/core/delivery/impact';
import { linkBranch } from '@/core/delivery/model';
import { DIFF_PER_FILE, DIFF_TOTAL, affectedLinks, diffBudget, pathMatches } from '@/core/delivery/pulls';
import { watchedKeys } from '@/core/delivery/regression';
import { describeError } from '@/core/format/errors';
import { readyAgentFor } from '@/services/agent/registry';
import { buildContext } from '@/services/claude/context';
import type { StructuredTarget } from '@/services/claude/engines';
import { structuredCall } from '@/services/claude/engines';
import { prisma } from '@/services/db/client';
import { latestKeys, readWindow } from '@/services/metrics/store';
import { traceSettings } from '@/services/traces/settings';
import { spanStore, spansTable } from '@/services/traces/store';
import { projectClaude } from '@/services/settings/project-claude';
import { anthropicKey, assistantSettings } from '@/services/settings/settings';
import { gitHubFailure } from './github';
import { DeliveryError, clientOf } from './repos';

export async function topEndpoints(projectId: string, now = Date.now()): Promise<ImpactEndpoint[]> {
  try {
    await spanStore();
    const [rows, settings, resources] = await Promise.all([
      prisma.$queryRaw<{ service: string; name: string; calls: bigint; p95: number | null; errors: bigint }[]>(Prisma.sql`
        SELECT service, name, count(*) AS calls,
               percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_us) / 1000.0 AS p95,
               count(*) FILTER (WHERE status = 2) AS errors
        FROM ${spansTable}
        WHERE project_id = ${projectId} AND started_at >= ${new Date(now - 30 * 60_000)} AND (kind = 2 OR parent_id IS NULL)
        GROUP BY service, name
        ORDER BY calls DESC
        LIMIT 60
      `),
      traceSettings(projectId),
      prisma.resource.findMany({ where: { projectId }, select: { id: true, name: true } }),
    ]);
    const byId = new Map(resources.map((resource) => [resource.id, resource.name]));
    const byName = new Set(resources.map((resource) => resource.name));
    return rows.map((row) => {
      const mapped = settings.services[row.service];
      const calls = Number(row.calls);
      return {
        service: row.service,
        resource: mapped ? byId.get(mapped) ?? null : byName.has(row.service) ? row.service : null,
        name: row.name,
        perMin: calls / 30,
        p95Ms: row.p95 === null ? null : Number(row.p95),
        errorPct: calls ? (Number(row.errors) / calls) * 100 : null,
      };
    });
  } catch {
    return [];
  }
}

async function currentLoad(resources: readonly { id: string; name: string }[], now = Date.now()): Promise<{ resource: string; values: { key: string; avg: number }[] }[]> {
  const out: { resource: string; values: { key: string; avg: number }[] }[] = [];
  for (const resource of resources.slice(0, 8)) {
    try {
      const keys = watchedKeys(await latestKeys(resource.id, now)).map((entry) => entry.key).slice(0, 12);
      if (!keys.length) continue;
      const read = await readWindow(resource.id, keys, { from: now - 3_600_000, to: now, tier: 'raw', bucketSec: 300 });
      const values = keys
        .map((key) => {
          const points = read.series[key] ?? [];
          return points.length ? { key, avg: points.reduce((sum, point) => sum + point.avg, 0) / points.length } : null;
        })
        .filter((value): value is { key: string; avg: number } => value !== null);
      out.push({ resource: resource.name, values });
    } catch {
      continue;
    }
  }
  return out;
}

export type ImpactOutcome = { impact: ImpactResult; analysisId: string; model: string } | { error: string };

export async function analyzePull(request: { projectId: string; userId: string; repositoryId: string; number: number; language: OutputLanguage; pick?: { model?: string | null; effort?: string | null } | null }): Promise<ImpactOutcome> {
  const repository = await prisma.codeRepository.findFirst({
    where: { id: request.repositoryId, projectId: request.projectId },
    include: { credential: true, links: { include: { resource: { select: { id: true, name: true, kind: true } } }, orderBy: { createdAt: 'asc' } } },
  });
  if (!repository) return { error: 'delivery.error.repository' };
  const settings = await assistantSettings();
  const engine = analysisEngine(settings, 'manual');
  const scope = resolveChoice(settings, await projectClaude(request.projectId), 'pullImpact', request.pick);
  const language = languageOf(settings, 'manual', request.language);
  let target: StructuredTarget;
  if (engine === 'claude-code') target = { engine: 'claude-code' };
  else if (engine === 'agent') {
    const agent = await readyAgentFor(request.userId);
    if (!agent) return { error: 'delivery.pull.error.noAgent' };
    target = { engine: 'agent', agentId: agent.id, machine: agent.name };
  } else {
    const { key } = await anthropicKey();
    if (!key) return { error: 'delivery.pull.error.noKey' };
    target = { engine: 'api', apiKey: key, fallbacks: settings.fallbacks };
  }
  const fullName = `${repository.owner}/${repository.name}`;
  let pull;
  let files;
  try {
    const client = clientOf(repository.credential);
    [pull, files] = await Promise.all([client.pull(repository.owner, repository.name, request.number), client.pullFiles(repository.owner, repository.name, request.number)]);
  } catch (error) {
    return { error: error instanceof DeliveryError ? error.key : gitHubFailure(error) };
  }
  const input = { effort: scope.effort, language, label: `${fullName}#${pull.number} ${pull.title}`.slice(0, 200), repositoryId: repository.id, repository: fullName, number: pull.number, headSha: pull.head.sha };
  const row = await prisma.analysis.create({
    data: {
      projectId: request.projectId,
      engine,
      model: scope.model,
      trigger: 'manual',
      kind: 'pull',
      input,
      createdById: request.userId,
    },
  });
  const tried: TriedAttempt[] = [];
  try {
    const names = files.map((file) => file.filename);
    const matched = new Map(affectedLinks(repository.links, names).map(({ link, files: hits }) => [link.id, hits.length]));
    const reach = new Map<string, string[]>();
    for (const file of names) {
      const servers = repository.links.filter((link) => link.paths.length && pathMatches(link.paths, file)).map((link) => link.resource.name);
      if (servers.length) reach.set(file, servers);
    }
    const targets: ImpactTarget[] = repository.links.map((link) => ({
      resourceId: link.resource.id,
      name: link.resource.name,
      kind: link.resource.kind,
      workflow: link.workflow,
      branch: linkBranch(link, repository.defaultBranch) ?? (link.tagPattern ? `tags matching ${link.tagPattern}` : 'default branch'),
      environment: link.environment,
      paths: link.paths,
      matched: matched.get(link.id) ?? 0,
      deploysOnMerge: linkBranch(link, repository.defaultBranch) === pull.base.ref,
    }));
    const reached = repository.links.filter((link) => (matched.get(link.id) ?? 0) > 0).map((link) => link.resource);
    const priority = new Set(reach.keys());
    const [live, endpoints, load] = await Promise.all([buildContext({ projectId: request.projectId, history: false }), topEndpoints(request.projectId), currentLoad(reached)]);
    const pullFacts = pullBlock({
      repository: fullName,
      number: pull.number,
      title: pull.title,
      author: pull.user?.login ?? null,
      base: pull.base.ref,
      head: pull.head.ref,
      body: pull.body ?? null,
      additions: pull.additions ?? 0,
      deletions: pull.deletions ?? 0,
      files: pull.changed_files ?? files.length,
      commits: pull.commits ?? 0,
      labels: (pull.labels ?? []).map((label) => label.name),
    });
    const contextFor = (share: number) => {
      const budget = diffBudget(files, priority, Math.round(DIFF_TOTAL * share), Math.round(DIFF_PER_FILE * share));
      return [live, pullFacts, filesBlock(files, reach), diffBlock(budget.included, budget.omitted), targetsBlock(targets), endpointsBlock(endpoints), loadBlock(load)].join('\n\n');
    };
    const known = new Set(repository.links.map((link) => link.resource.id));
    const resourceNames = new Map(repository.links.map((link) => [link.resource.id, link.resource.name]));
    let attempt: Attempt = { effort: scope.effort, share: 1 };
    for (;;) {
      try {
        const outcome = await structuredCall({
          target,
          schema: pullImpactSchema,
          jsonSchema: PULL_IMPACT_JSON_SCHEMA,
          jsonShape: PULL_IMPACT_JSON_SHAPE,
          context: contextFor(attempt.share),
          instruction: impactInstruction(language),
          model: scope.model,
          effort: attempt.effort,
        });
        if (!outcome.result) throw new StructuredFailure(saidInstead(outcome.text) || 'Claude returned no analysis.', 'shape');
        const impact = impactOf(outcome.result, known, files);
        const model = outcome.model ?? scope.model;
        await prisma.analysis.update({
          where: { id: row.id },
          data: {
            status: 'SUCCEEDED',
            finishedAt: new Date(),
            model,
            input: { ...input, effort: attempt.effort, share: attempt.share, attempts: tried as unknown as Prisma.InputJsonValue },
            summary: impact.summary.slice(0, 1000) || null,
            text: impactReport(impact, resourceNames),
            actions: impact as unknown as Prisma.InputJsonValue,
          },
        });
        return { impact, analysisId: row.id, model };
      } catch (error) {
        const reason = failureReason(error);
        tried.push({ ...attempt, reason, error: describeError(error).slice(0, 400) });
        const next = nextAttempt(attempt, reason, tried.length);
        if (!next) throw error;
        attempt = next;
      }
    }
  } catch (error) {
    const message = describeError(error);
    await prisma.analysis.update({ where: { id: row.id }, data: { status: 'FAILED', finishedAt: new Date(), error: message, input: { ...input, attempts: tried as unknown as Prisma.InputJsonValue } } });
    return { error: message };
  }
}
