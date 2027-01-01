import { saidInstead, toldFailure } from '@/core/claude/attempts';
import type { EngineFile } from '@/core/files/claude';
import type { OutputLanguage } from '@/core/claude/prompts';
import { languageOf } from '@/core/claude/scopes';
import type { FlowDefinition } from '@/core/deployflow/model';
import type { PlannedFlow } from '@/core/deployflow/plan';
import { FLOW_PLAN_JSON_SCHEMA, FLOW_PLAN_JSON_SHAPE, catalogBlock, currentFlowBlock, flowInstruction, flowPlanSchema, plannedFlow } from '@/core/deployflow/plan';
import { describeError } from '@/core/format/errors';
import { structuredCall } from '@/services/claude/engines';
import { prisma } from '@/services/db/client';
import { claudeFor, claudeTarget } from '@/services/settings/project-claude';
import { planCatalog } from './facts';

export type FlowDraftOutcome = { flow: PlannedFlow; model: string; analysisId: string } | { error: string; analysisId?: string };

export async function draftFlow(request: { projectId: string; userId: string; prompt: string; current: FlowDefinition | null; language: OutputLanguage | null; pick?: { model?: string | null; effort?: string | null } | null; files?: readonly EngineFile[] }): Promise<FlowDraftOutcome> {
  const catalog = await planCatalog(request.projectId);
  if (!catalog.links.length) return { error: 'deployflow.plan.error.noTargets' };
  const run = await claudeFor(request.projectId, 'deployFlows', request.pick);
  const target = await claudeTarget(run, request.userId);
  if ('error' in target) return { error: target.error === 'noAgent' ? 'deployflow.plan.error.noAgent' : 'deployflow.plan.error.noKey' };
  const language = languageOf(run.settings, 'manual', request.language);
  const analysis = await prisma.analysis.create({
    data: {
      projectId: request.projectId,
      engine: run.engine,
      model: run.model,
      trigger: 'manual',
      kind: 'deployflow',
      input: { effort: run.effort, language, label: request.prompt.slice(0, 200), request: request.prompt.slice(0, 2000) },
      createdById: request.userId,
    },
  });
  try {
    const context = [catalogBlock(catalog), request.current ? currentFlowBlock(request.current) : '', `<flow_request>\n${request.prompt}\n</flow_request>`].filter(Boolean).join('\n\n');
    const outcome = await structuredCall({
      target: target.target,
      files: request.files,
      schema: flowPlanSchema,
      jsonSchema: FLOW_PLAN_JSON_SCHEMA,
      jsonShape: FLOW_PLAN_JSON_SHAPE,
      context,
      instruction: flowInstruction(language, Boolean(request.current)),
      model: run.model,
      effort: run.effort,
    });
    if (!outcome.result) throw new Error(saidInstead(outcome.text) || 'Claude returned no flow.');
    const flow = plannedFlow(outcome.result, catalog);
    const model = outcome.model ?? run.model;
    const report = [flow.summary, ...flow.gaps.map((gap) => `- ${gap}`), ...flow.dropped.map((item) => `- dropped ${item.step}: ${item.reason}`)].filter(Boolean).join('\n');
    if (!flow.definition.steps.length) {
      await prisma.analysis.update({ where: { id: analysis.id }, data: { status: 'FAILED', finishedAt: new Date(), model, summary: flow.summary || null, error: 'deployflow.plan.error.empty', text: report } });
      return { error: 'deployflow.plan.error.empty', analysisId: analysis.id };
    }
    await prisma.analysis.update({ where: { id: analysis.id }, data: { status: 'SUCCEEDED', finishedAt: new Date(), model, summary: flow.summary || null, text: report } });
    return { flow, model, analysisId: analysis.id };
  } catch (error) {
    const message = describeError(error);
    await prisma.analysis.update({ where: { id: analysis.id }, data: { status: 'FAILED', finishedAt: new Date(), error: message } });
    return { error: toldFailure(error), analysisId: analysis.id };
  }
}
