'use server';

import { z } from 'zod';
import type { FlowForm } from '@/core/botflow/model';
import { flowFormSchema } from '@/core/botflow/model';
import { MAX_DESIGN_FLOWS, MAX_DESIGN_TURNS, MAX_FLOW_PROMPT } from '@/core/botflow/plan';
import type { AdvicePayload, AdviceStepView, AdviceTarget } from '@/core/bots/advice';
import { withSettings } from '@/core/bots/advice';
import { MAX_DESIGN_REFERENCE } from '@/core/bots/design';
import { describeError } from '@/core/format/errors';
import { audit } from '@/services/audit/log';
import { requireFeature } from '@/services/auth/guard';
import type { AdviceListItem, AdviceSubject, AdviceView, AdvisorData } from '@/services/bots/advisor';
import { adviceView, advisorData, createAdvice, deleteAdvice, listAdvice } from '@/services/bots/advisor';
import type { AdviceFlowView } from '@/services/bots/advisor-flow';
import { adviceFlow, designAdviceFlow } from '@/services/bots/advisor-flow';
import { ownStep, settleStep, stepView } from '@/services/bots/advisor-steps';
import type { FlowDesignResult } from '@/services/bots/flow-designer';
import { flowById } from '@/services/bots/flows';
import { botById, botKnowledge } from '@/services/bots/repo';
import type { Deferred } from '@/services/claude/deferred';
import { settleOrDefer } from '@/services/claude/deferred';
import { fileIdsSchema, withRequestFiles } from '@/services/files/request';
import { getLocale } from '@/services/panel/locale';
import type { FormResult } from '@/features/settings/actions';
import { deleteKnowledgeAction, saveBotAction, saveKnowledgeAction, setBotEnabledAction } from './actions';
import { publishFlowAction, setFlowEnabledAction } from './flow-actions';

type Failure = { error: string };

const subjectSchema = z.object({ botId: z.string().min(1).max(64).nullable(), flowId: z.string().min(1).max(64).nullable() }).refine((value) => value.botId !== null || value.flowId === null);

export async function startAdviceAction(subject: AdviceSubject): Promise<{ id: string } | Failure> {
  const user = await requireFeature('bots.claude');
  const parsed = subjectSchema.safeParse(subject);
  if (!parsed.success) return { error: 'bots.advisor.error.missing' };
  return createAdvice({ ...parsed.data, userId: user.id });
}

export async function advisorAction(subject: AdviceSubject): Promise<AdvisorData> {
  const user = await requireFeature('bots.claude');
  return advisorData(subjectSchema.parse(subject), user, await getLocale());
}

export async function listAdviceAction(subject: AdviceSubject, cursor: string | null): Promise<{ items: AdviceListItem[]; next: string | null }> {
  const user = await requireFeature('bots.claude');
  return listAdvice({ ...subjectSchema.parse(subject), userId: user.id, cursor });
}

export async function adviceAction(id: string): Promise<AdviceView | null> {
  const user = await requireFeature('bots.claude');
  return adviceView(id, user.id);
}

export async function deleteAdviceAction(id: string): Promise<FormResult> {
  const user = await requireFeature('bots.claude');
  return (await deleteAdvice(id, user.id)) ? { ok: 'bots.advisor.deleted' } : { error: 'bots.advisor.error.missing' };
}

type Applied = { ok: true; made?: AdviceTarget[] } | Failure;

const outcome = (result: object | undefined): Applied => {
  const error = (result as { error?: unknown } | undefined)?.error;
  return typeof error === 'string' && error ? { error } : { ok: true };
};

async function applySettings(botId: string, payload: AdvicePayload): Promise<Applied> {
  if (payload.input.kind !== 'bot.settings') return { error: 'bots.advisor.error.missing' };
  const bot = await botById(botId);
  if (!bot) return { error: 'bots.error.missing' };
  const now = { ...bot.config, name: bot.name, description: bot.description } as Record<string, unknown>;
  const moved = payload.changes.some((change) => ![change.from, change.to].some((value) => JSON.stringify(value) === JSON.stringify(now[change.field])));
  if (moved) return { error: 'bots.advisor.error.stale' };
  return outcome(await saveBotAction(botId, withSettings({ name: bot.name, description: bot.description, purpose: bot.purpose, audience: bot.audience, enabled: bot.enabled, config: bot.config }, payload.input.settings)));
}

async function applyKnowledge(botId: string, payload: AdvicePayload): Promise<Applied> {
  const { input, entry } = payload;
  const current = entry ? (await botKnowledge(botId)).find((item) => item.id === entry.id) : null;
  if (entry && !current) return { error: 'bots.error.knowledgeMissing' };
  if (entry && current?.content !== entry.before) return { error: 'bots.advisor.error.stale' };
  if (input.kind === 'knowledge.remove') return entry ? outcome(await deleteKnowledgeAction(botId, entry.id)) : { error: 'bots.error.knowledgeMissing' };
  if (input.kind !== 'knowledge.save') return { error: 'bots.advisor.error.missing' };
  return outcome(await saveKnowledgeAction(botId, entry?.id ?? null, { title: input.title, content: input.content, enabled: current?.enabled ?? true }));
}

async function applyPayload(payload: AdvicePayload): Promise<Applied> {
  const { input, bot, flow } = payload;
  if (!bot) return { error: 'bots.advisor.error.missing' };
  switch (input.kind) {
    case 'bot.settings':
      return applySettings(bot.id, payload);
    case 'bot.switch':
      return outcome(await setBotEnabledAction(bot.id, input.on));
    case 'knowledge.save':
    case 'knowledge.remove':
      return applyKnowledge(bot.id, payload);
    case 'flow.publish': {
      const record = flow ? await flowById(bot.id, flow.id) : null;
      if (!record) return { error: 'botflow.error.missing' };
      return outcome(await publishFlowAction(bot.id, record.id, record.revision, true));
    }
    case 'flow.switch':
      return flow ? outcome(await setFlowEnabledAction(bot.id, flow.id, input.on)) : { error: 'botflow.error.missing' };
    default:
      return { error: 'bots.advisor.error.missing' };
  }
}

export async function applyAdviceStepAction(id: string): Promise<{ step: AdviceStepView } | Failure> {
  const user = await requireFeature('bots.claude');
  const row = await ownStep(id, user.id);
  if (!row) return { error: 'bots.advisor.error.missing' };
  if (row.status !== 'open' && row.status !== 'failed') return { step: stepView(row) };
  const payload = row.payload as unknown as AdvicePayload;
  const applied = await applyPayload(payload);
  if ('error' in applied) return { step: await settleStep(id, { status: 'failed', userId: user.id, error: applied.error }) };
  await audit('bots.advice.applied', { bot: payload.bot?.name ?? '', kind: payload.input.kind, flow: payload.flow?.name ?? '' }, { userId: user.id });
  return { step: await settleStep(id, { status: 'done', userId: user.id }) };
}

const madeSchema = z.array(z.object({ id: z.string().min(1).max(64), name: z.string().max(200) })).max(MAX_DESIGN_FLOWS);

export async function decideAdviceStepAction(id: string, status: 'open' | 'done' | 'dismissed', made: AdviceTarget[] = []): Promise<{ step: AdviceStepView } | Failure> {
  const user = await requireFeature('bots.claude');
  const row = await ownStep(id, user.id);
  if (!row || !['open', 'done', 'dismissed'].includes(status)) return { error: 'bots.advisor.error.missing' };
  const payload = row.payload as unknown as AdvicePayload;
  const byHand = ['task', 'flow.create', 'flow.change', 'bot.create'].includes(payload.input.kind);
  if (status === 'done' && !byHand) return { error: 'bots.advisor.error.missing' };
  if (status === 'open' && row.status === 'done' && payload.input.kind !== 'task') return { error: 'bots.advisor.error.missing' };
  const parsed = madeSchema.safeParse(made);
  if (status === 'done' && payload.input.kind !== 'task') await audit('bots.advice.applied', { bot: payload.bot?.name ?? '', kind: payload.input.kind, flow: payload.flow?.name ?? '' }, { userId: user.id });
  return { step: await settleStep(id, { status, userId: user.id, made: parsed.success && parsed.data.length ? parsed.data : undefined }) };
}

function openForm(value: unknown): FlowForm | null {
  const parsed = flowFormSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export async function openAdviceFlowAction(id: string, open: unknown): Promise<AdviceFlowView | Failure> {
  const user = await requireFeature(['bots.claude', 'bots.flows.edit']);
  const row = await ownStep(id, user.id);
  return row ? adviceFlow(row, openForm(open)) : { error: 'bots.advisor.error.missing' };
}

const designSchema = z.object({
  prompt: z.string().trim().max(MAX_FLOW_PROMPT, 'botflow.claude.promptLong').default(''),
  reference: z.string().max(MAX_DESIGN_REFERENCE, 'bots.design.error.reference').default(''),
  earlier: z.array(z.string().max(MAX_FLOW_PROMPT * 2)).max(MAX_DESIGN_TURNS).default([]),
  current: z.array(z.object({ id: z.string().min(1).max(64), form: flowFormSchema })).max(MAX_DESIGN_FLOWS).default([]),
  files: fileIdsSchema,
  open: z.unknown().optional(),
});

export async function designAdviceFlowAction(id: string, input: z.input<typeof designSchema>): Promise<Deferred<FlowDesignResult | Failure>> {
  const user = await requireFeature(['bots.claude', 'bots.flows.edit']);
  const row = await ownStep(id, user.id);
  if (!row) return { error: 'bots.advisor.error.missing' };
  const parsed = designSchema.safeParse(input);
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? '';
    return { error: /^(botflow|bots)\./.test(message) ? message : 'botflow.error.invalid' };
  }
  const { files, open, ...request } = parsed.data;
  return settleOrDefer(user.id, async () => {
    try {
      const design = await withRequestFiles(files, { ownerId: user.id, place: 'bots', projectId: null }, (attached) => designAdviceFlow(row, user.id, { ...request, files: attached, open: openForm(open) }));
      if ('error' in design) return design;
      const payload = row.payload as unknown as AdvicePayload;
      await audit('bots.flow.designed', { bot: payload.bot?.name ?? '', flows: design.flows.filter((flow) => flow.returned).length, steps: design.flows.reduce((sum, flow) => sum + (flow.returned ? flow.form.definition.steps.length : 0), 0), model: design.model }, { userId: user.id });
      return design;
    } catch (error) {
      return { error: describeError(error) };
    }
  });
}
