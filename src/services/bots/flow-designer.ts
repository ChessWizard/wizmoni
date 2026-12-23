import type { FlowIssue } from '@/core/botflow/check';
import { checkFlow } from '@/core/botflow/check';
import type { FlowForm } from '@/core/botflow/model';
import type { DesignOutside, DesignRequest } from '@/core/botflow/plan';
import { DESIGN_QUESTION_MAX, FLOW_DESIGN_JSON_SCHEMA, FLOW_DESIGN_JSON_SHAPE, MAX_DESIGN_FLOWS, MAX_DESIGN_QUESTIONS, applyPlan, designContext, designInstruction, flowDesignSchema, relink } from '@/core/botflow/plan';
import type { PdfFile } from '@/services/claude/engines';
import { structuredCall } from '@/services/claude/engines';
import { assistantSettings } from '@/services/settings/settings';
import { targetFor } from './designer';
import { checkContextOf, flowSetup, otherFlow } from './flow-views';
import { botFlows, flowSecretNames } from './flows';
import type { BotRecord } from './repo';
import { botKnowledge } from './repo';

export interface DesignedFlow {
  id: string;
  form: FlowForm;
  issues: FlowIssue[];
  returned: boolean;
}

export interface FlowDesignResult {
  summary: string;
  questions: string[];
  outside: DesignOutside;
  flows: DesignedFlow[];
  model: string;
}

export async function designFlows(input: { bot: BotRecord; userId: string; request: DesignRequest; file: PdfFile | null; fallbackName: string }): Promise<FlowDesignResult | { error: string }> {
  const { bot, request } = input;
  const target = await targetFor(input.userId);
  if ('error' in target) return target;
  if (input.file && target.target.engine !== 'api') return { error: 'botflow.claude.pdfEngine' };
  const [records, secrets, setup, knowledge, settings] = await Promise.all([botFlows(bot.id), flowSecretNames(bot.id), flowSetup(bot.id), botKnowledge(bot.id), assistantSettings()]);
  const names = secrets.map((secret) => secret.name);
  const own = new Set(request.current.map((flow) => flow.id));
  const others = records.map(otherFlow).filter((flow) => !own.has(flow.id));
  const scope = settings.analysis;
  const context = designContext(
    {
      bot: { name: bot.name, description: bot.description, audience: bot.audience, language: bot.config.language, persona: bot.config.persona, outside: bot.config.outside },
      knowledge: knowledge.map((entry) => entry.title).slice(0, 40),
      existing: others,
      secrets: names,
      gateway: setup.gateway,
    },
    request,
  );
  const outcome = await structuredCall({ target: target.target, schema: flowDesignSchema, jsonSchema: FLOW_DESIGN_JSON_SCHEMA, jsonShape: FLOW_DESIGN_JSON_SHAPE, context, instruction: designInstruction(request), model: scope.model, effort: scope.effort, files: input.file ? [input.file] : [] });
  if (!outcome.result) return { error: outcome.text.trim().slice(0, 400) || 'botflow.claude.nothing' };
  const plans = (request.only ? outcome.result.flows.slice(0, 1) : outcome.result.flows).slice(0, MAX_DESIGN_FLOWS);
  if (!plans.length && !request.current.length) return { error: 'botflow.claude.nothing' };
  const current = new Map(request.current.map((flow) => [flow.id, flow.form]));
  const made = new Map<string, FlowForm>(request.current.map((flow) => [flow.id, flow.form]));
  const renamed = new Map<string, string>();
  const returned = new Set<string>();
  let number = [...made.keys()].filter((id) => id.startsWith('#')).length;
  for (const plan of plans) {
    const wanted = plan.id.trim();
    const known = request.only ? (request.current[0]?.id ?? wanted) : wanted;
    const id = current.has(known) ? known : `#${(number += 1)}`;
    if (wanted && wanted !== id) renamed.set(wanted, id);
    returned.add(id);
    made.set(id, applyPlan(plan, current.get(id) ?? null, input.fallbackName));
  }
  const list = [...made].map(([id, form]) => ({ id, form: renamed.size && returned.has(id) ? { ...form, definition: relink(form.definition, renamed) } : form }));
  const drafts = list.map((flow) => otherFlow({ id: flow.id, ...flow.form, enabled: true }));
  return {
    summary: outcome.result.summary.trim(),
    questions: outcome.result.questions
      .map((question) => question.trim().slice(0, DESIGN_QUESTION_MAX))
      .filter(Boolean)
      .slice(0, MAX_DESIGN_QUESTIONS),
    outside: outcome.result.outside,
    flows: list.map((flow) => ({ ...flow, returned: returned.has(flow.id), issues: checkFlow(flow.form.definition, checkContextOf(flow.id, setup, [...others, ...drafts.filter((draft) => draft.id !== flow.id)], names)) })),
    model: outcome.model ?? scope.model,
  };
}
