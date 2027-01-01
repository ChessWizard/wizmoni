import type { FlowIssue } from '@/core/botflow/check';
import { checkFlow } from '@/core/botflow/check';
import type { FlowForm } from '@/core/botflow/model';
import type { DesignOutside, DesignRequest } from '@/core/botflow/plan';
import { DESIGN_QUESTION_MAX, FLOW_DESIGN_JSON_SCHEMA, FLOW_DESIGN_JSON_SHAPE, MAX_DESIGN_FLOWS, MAX_DESIGN_QUESTIONS, applyPlan, designContext, designInstruction, flowDesignSchema, relink } from '@/core/botflow/plan';
import { saidInstead } from '@/core/claude/attempts';
import type { EngineFile } from '@/core/files/claude';
import { asApproved, templateBrief } from '@/core/whatsapp/brief';
import { structuredCall } from '@/services/claude/engines';
import { assistantSettings } from '@/services/settings/settings';
import { targetFor } from './designer';
import { checkContextOf, flowSetup, otherFlow } from './flow-views';
import { botFlows, flowSecretNames } from './flows';
import type { BotRecord } from './repo';
import { botKnowledge } from './repo';
import { knownLists, refreshLists } from './templates';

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

export async function designFlows(input: { bot: BotRecord; userId: string; request: DesignRequest; files?: readonly EngineFile[]; fallbackName: string }): Promise<FlowDesignResult | { error: string }> {
  const { bot, request } = input;
  const target = await targetFor(input.userId);
  if ('error' in target) return target;
  const [records, secrets, setup, knowledge, settings] = await Promise.all([botFlows(bot.id), flowSecretNames(bot.id), flowSetup(bot.id), botKnowledge(bot.id), assistantSettings()]);
  if (setup.numbers.length) await refreshLists(bot.id);
  const lists = knownLists(setup.numbers);
  const used = request.current.flatMap((flow) => flow.form.definition.steps.flatMap((step) => (step.kind === 'template' ? [step.template] : [])));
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
      templates: templateBrief(lists, `${request.prompt}\n${request.reference}\n${request.earlier.join('\n')}`, used),
    },
    request,
  );
  const outcome = await structuredCall({ target: target.target, schema: flowDesignSchema, jsonSchema: FLOW_DESIGN_JSON_SCHEMA, jsonShape: FLOW_DESIGN_JSON_SHAPE, context, instruction: designInstruction(request), model: scope.model, effort: scope.effort, files: input.files });
  if (!outcome.result) return { error: saidInstead(outcome.text) || 'botflow.claude.nothing' };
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
    const before = current.get(id) ?? null;
    const form = applyPlan(plan, before, input.fallbackName);
    made.set(id, { ...form, definition: asApproved(form.definition, lists, before?.definition ?? null) });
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
