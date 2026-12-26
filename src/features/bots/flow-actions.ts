'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { blocking } from '@/core/botflow/check';
import type { RunStatus } from '@/core/botflow/engine';
import { RUN_STATUSES } from '@/core/botflow/engine';
import type { FlowForm, FlowView } from '@/core/botflow/model';
import { CLAUDE_USES, FLOW_NAME_MAX, MAX_FLOWS, SECRET_NAME, flowDefinitionSchema, flowFormSchema } from '@/core/botflow/model';
import { MAX_DESIGN_FLOWS, MAX_DESIGN_TURNS, MAX_FLOW_PROMPT, relink } from '@/core/botflow/plan';
import type { FlowTiming } from '@/core/botflow/schedule';
import { RUNNING_RULES, flowTimingSchema } from '@/core/botflow/schedule';
import { MAX_DESIGN_REFERENCE } from '@/core/bots/design';
import { OUTSIDE_MODES, botConfigSchema } from '@/core/bots/model';
import { isTimeZone } from '@/core/flows/cron';
import { describeError } from '@/core/format/errors';
import { fileIdsSchema, withRequestFiles } from '@/services/files/request';
import { whatsappStoredSchema } from '@/core/whatsapp/model';
import { audit } from '@/services/audit/log';
import { requireFeature } from '@/services/auth/guard';
import { flowAnswer, flowPick } from '@/services/bots/flow-claude';
import type { FlowDesignResult } from '@/services/bots/flow-designer';
import { designFlows } from '@/services/bots/flow-designer';
import type { FlowRecord, FlowRunView } from '@/services/bots/flows';
import { FlowProblem, botFlows, createFlows, deleteFlow, deleteFlowSecret, flowById, flowRuns, flowSecretNames, flowSecrets, moveFlow, publishFlow, restoreFlow, saveFlow, saveFlowSecret, setFlowEnabled, setFlowTiming } from '@/services/bots/flows';
import { closureOf, flowIssues, flowNumbers, flowViewOf } from '@/services/bots/flow-views';
import type { BotRecord } from '@/services/bots/repo';
import { botById, updateBot } from '@/services/bots/repo';
import type { Deferred } from '@/services/claude/deferred';
import { settleOrDefer } from '@/services/claude/deferred';
import type { FormResult } from '@/features/settings/actions';
import { requestPreview } from './whatsapp/flows';

type Failure = { error: string; detail?: string };

const MAX_SECRETS = 40;

function refresh(botId: string, flowId?: string): void {
  revalidatePath(`/bots/${botId}`);
  if (flowId) revalidatePath(`/bots/${botId}/flows/${flowId}`);
}

function issueOf(error: z.ZodError): string {
  const message = error.issues[0]?.message ?? '';
  return message.startsWith('botflow.') ? message : 'botflow.error.invalid';
}

async function guarded<T>(work: () => Promise<T>): Promise<T | Failure> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof FlowProblem) return { error: error.message };
    throw error;
  }
}

const SOURCES = ['blank', 'starter', 'import', 'claude', 'copy'] as const;
export type FlowSource = (typeof SOURCES)[number];

const createSchema = z.object({ source: z.enum(SOURCES), flows: z.array(flowFormSchema).min(1).max(MAX_FLOWS) });

export async function createFlowsAction(botId: string, input: { source: FlowSource; flows: unknown[] }): Promise<{ ids: string[] } | Failure> {
  const user = await requireFeature('bots.flows.edit');
  const bot = await botById(botId);
  if (!bot) return { error: 'bots.error.missing' };
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) return { error: issueOf(parsed.error) };
  const link = (forms: readonly FlowForm[], ids: readonly string[]) => {
    const known = new Map(ids.map((id, index) => [`#${index + 1}`, id]));
    return forms.map((form) => {
      const definition = relink(form.definition, known);
      return definition.steps.some((step, index) => step !== form.definition.steps[index]) ? { ...form, definition } : form;
    });
  };
  const created = await guarded(() => createFlows(botId, parsed.data.flows, user.id, link));
  if ('error' in created) return created;
  for (const flow of created) await audit('bots.flow.created', { bot: bot.name, flow: flow.name, source: parsed.data.source, steps: flow.definition.steps.length }, { userId: user.id });
  refresh(botId);
  return { ids: created.map((flow) => flow.id) };
}

export async function duplicateFlowAction(botId: string, id: string): Promise<{ ids: string[] } | Failure> {
  await requireFeature('bots.flows.edit');
  const flow = await flowById(botId, id);
  if (!flow) return { error: 'botflow.error.missing' };
  const settings = { ...flow.definition.settings, words: [] };
  return createFlowsAction(botId, { source: 'copy', flows: [{ name: flow.name.slice(0, FLOW_NAME_MAX), description: flow.description, definition: { ...flow.definition, settings } }] });
}

export async function saveFlowAction(botId: string, id: string, input: unknown, revision: number): Promise<{ flow: FlowRecord } | Failure> {
  const user = await requireFeature('bots.flows.edit');
  const bot = await botById(botId);
  if (!bot) return { error: 'bots.error.missing' };
  const parsed = flowFormSchema.safeParse(input);
  if (!parsed.success) return { error: issueOf(parsed.error) };
  const saved = await guarded(() => saveFlow(botId, id, parsed.data, Math.trunc(Number(revision)) || 0));
  if ('error' in saved) return saved;
  await audit('bots.flow.saved', { bot: bot.name, flow: saved.name, steps: saved.definition.steps.length }, { userId: user.id });
  refresh(botId, id);
  return { flow: saved };
}

export async function currentFlowAction(botId: string, id: string): Promise<{ flow: FlowRecord } | Failure> {
  await requireFeature('bots.flows.edit');
  const flow = await flowById(botId, id);
  return flow ? { flow } : { error: 'botflow.error.missing' };
}

export async function publishFlowAction(botId: string, id: string, revision: number, enable: boolean): Promise<{ flow: FlowRecord } | Failure> {
  const user = await requireFeature('bots.flows.publish');
  const [bot, flow] = await Promise.all([botById(botId), flowById(botId, id)]);
  if (!bot) return { error: 'bots.error.missing' };
  if (!flow) return { error: 'botflow.error.missing' };
  if (blocking(await flowIssues(botId, id, flow.definition)).length) return { error: 'botflow.error.blocked' };
  const done = await guarded(async () => {
    const published = await publishFlow(botId, id, Math.trunc(Number(revision)) || 0);
    return enable && !published.enabled ? setFlowEnabled(botId, id, true) : published;
  });
  if ('error' in done) return done;
  await audit('bots.flow.published', { bot: bot.name, flow: done.name, version: done.version, enabled: done.enabled }, { userId: user.id });
  refresh(botId, id);
  return { flow: done };
}

export async function restoreFlowAction(botId: string, id: string): Promise<{ flow: FlowRecord } | Failure> {
  const user = await requireFeature('bots.flows.edit');
  const bot = await botById(botId);
  if (!bot) return { error: 'bots.error.missing' };
  const restored = await guarded(() => restoreFlow(botId, id));
  if ('error' in restored) return restored;
  await audit('bots.flow.restored', { bot: bot.name, flow: restored.name, version: restored.version }, { userId: user.id });
  refresh(botId, id);
  return { flow: restored };
}

export async function setFlowEnabledAction(botId: string, id: string, enabled: boolean): Promise<FormResult> {
  const user = await requireFeature('bots.flows.publish');
  const bot = await botById(botId);
  if (!bot) return { error: 'bots.error.missing' };
  const done = await guarded(() => setFlowEnabled(botId, id, Boolean(enabled)));
  if ('error' in done) return done;
  await audit(enabled ? 'bots.flow.enabled' : 'bots.flow.disabled', { bot: bot.name, flow: done.name }, { userId: user.id });
  refresh(botId, id);
  return { ok: enabled ? 'botflow.list.turnedOn' : 'botflow.list.turnedOff', detail: done.name };
}

async function changeTiming(botId: string, id: string, change: (timing: FlowTiming) => FlowTiming, event: string, details: (timing: FlowTiming) => Record<string, unknown>): Promise<{ timing: FlowTiming } | Failure> {
  const user = await requireFeature('bots.flows.publish');
  const bot = await botById(botId);
  if (!bot) return { error: 'bots.error.missing' };
  const done = await guarded(() => setFlowTiming(botId, id, change));
  if ('error' in done) return done;
  await audit(event, { bot: bot.name, flow: done.name, ...details(done.timing) }, { userId: user.id });
  refresh(botId, id);
  return { timing: done.timing };
}

export async function saveFlowTimingAction(botId: string, id: string, input: unknown): Promise<{ timing: FlowTiming } | Failure> {
  await requireFeature('bots.flows.publish');
  const parsed = flowTimingSchema.safeParse({ ...(typeof input === 'object' ? input : {}), pause: null });
  if (!parsed.success) return { error: issueOf(parsed.error) };
  return changeTiming(botId, id, (timing) => ({ ...parsed.data, pause: timing.pause }), 'bots.flow.scheduled', ({ from, until, windows, zone }) => ({ from, until, windows: windows.length, zone }));
}

const pauseSchema = z.object({ until: z.iso.datetime({ offset: true }).nullable(), running: z.enum(RUNNING_RULES) });

export async function pauseFlowAction(botId: string, id: string, input: { until: string | null; running: string }): Promise<{ timing: FlowTiming } | Failure> {
  await requireFeature('bots.flows.publish');
  const parsed = pauseSchema.safeParse(input);
  if (!parsed.success || (parsed.data.until && Date.parse(parsed.data.until) <= Date.now())) return { error: 'botflow.timing.error.past' };
  return changeTiming(botId, id, (timing) => ({ ...timing, pause: { at: new Date().toISOString(), ...parsed.data } }), 'bots.flow.paused', ({ pause }) => ({ until: pause?.until ?? null, running: pause?.running ?? null }));
}

export async function resumeFlowAction(botId: string, id: string): Promise<{ timing: FlowTiming } | Failure> {
  return changeTiming(botId, id, (timing) => ({ ...timing, pause: null }), 'bots.flow.resumed', () => ({}));
}

export async function deleteFlowAction(botId: string, id: string): Promise<FormResult> {
  const user = await requireFeature('bots.flows.edit');
  const [bot, flow] = await Promise.all([botById(botId), flowById(botId, id)]);
  if (!bot || !flow || !(await deleteFlow(botId, id))) return { error: 'botflow.error.missing' };
  await audit('bots.flow.deleted', { bot: bot.name, flow: flow.name }, { userId: user.id });
  refresh(botId);
  return { ok: 'botflow.list.deleted', detail: flow.name };
}

export async function moveFlowAction(botId: string, id: string, direction: -1 | 1): Promise<FormResult> {
  await requireFeature('bots.flows.edit');
  await moveFlow(botId, id, direction === -1 ? -1 : 1);
  refresh(botId);
  return { ok: 'form.saved' };
}

const modeSchema = z.object({ outside: z.enum(OUTSIDE_MODES), flowIntro: botConfigSchema.shape.flowIntro, timeZone: z.string().trim().max(64) });

export async function saveFlowModeAction(botId: string, input: { outside: string; flowIntro: string; timeZone: string }): Promise<FormResult> {
  const user = await requireFeature('bots.flows.edit');
  const bot = await botById(botId);
  if (!bot) return { error: 'bots.error.missing' };
  const parsed = modeSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message.startsWith('bots.') ? parsed.error.issues[0].message : 'bots.error.invalid' };
  if (parsed.data.timeZone && !isTimeZone(parsed.data.timeZone)) return { error: 'botflow.error.timeZone' };
  await updateBot(botId, { name: bot.name, description: bot.description, purpose: bot.purpose, audience: bot.audience, enabled: bot.enabled, config: { ...bot.config, ...parsed.data } });
  await audit('bots.flow.mode', { bot: bot.name, outside: parsed.data.outside, timeZone: parsed.data.timeZone }, { userId: user.id });
  refresh(botId);
  return { ok: 'form.saved' };
}

export async function saveFlowSecretAction(botId: string, name: string, value: string): Promise<FormResult> {
  const user = await requireFeature('bots.flows.secrets');
  const bot = await botById(botId);
  if (!bot) return { error: 'bots.error.missing' };
  const key = String(name).trim();
  const secret = String(value).trim();
  if (!SECRET_NAME.test(key)) return { error: 'botflow.error.secretName' };
  if (!secret || secret.length > 8000) return { error: 'botflow.error.secretValue' };
  const names = await flowSecretNames(botId);
  const known = names.some((item) => item.name === key);
  if (!known && names.length >= MAX_SECRETS) return { error: 'botflow.error.secretCount' };
  await saveFlowSecret(botId, key, secret);
  await audit('bots.flow.secret.saved', { bot: bot.name, name: key, replaced: known }, { userId: user.id });
  refresh(botId);
  return { ok: 'form.saved', detail: key };
}

export async function deleteFlowSecretAction(botId: string, name: string): Promise<FormResult> {
  const user = await requireFeature('bots.flows.secrets');
  const bot = await botById(botId);
  if (!bot) return { error: 'bots.error.missing' };
  if (!(await deleteFlowSecret(botId, String(name)))) return { error: 'botflow.error.secretMissing' };
  await audit('bots.flow.secret.deleted', { bot: bot.name, name: String(name) }, { userId: user.id });
  refresh(botId);
  return { ok: 'botflow.secrets.deleted', detail: String(name) };
}

export async function flowRunsAction(botId: string, flowId: string, filter: { cursor?: string | null; status?: string | null; take?: number }): Promise<{ items: FlowRunView[]; next: string | null }> {
  await requireFeature('bots.flows');
  const status = (RUN_STATUSES as readonly string[]).includes(filter.status ?? '') ? (filter.status as RunStatus) : null;
  return flowRuns(botId, flowId, { cursor: filter.cursor ?? null, status, take: Math.min(1000, Math.max(1, Math.trunc(filter.take ?? 25))) });
}

export async function exportFlowsAction(botId: string, flowId: string | null): Promise<{ flows: FlowView[] } | Failure> {
  await requireFeature('bots.flows.edit');
  const records = await botFlows(botId);
  const flows = flowId === null ? records.map(flowViewOf) : closureOf(records, [String(flowId)], '');
  return flows.length ? { flows } : { error: 'botflow.error.missing' };
}

export interface TriedRequest {
  ok: boolean;
  status: number | null;
  data: unknown;
  text: string;
  error: string | null;
  ms: number;
}

const values = z.record(z.string().max(40), z.string().max(4000)).default({});
const tryRequestSchema = z.object({ definition: flowDefinitionSchema, step: z.string().max(64), vars: values });

function hidden(text: string, secrets: Iterable<string>): string {
  let out = text;
  for (const secret of secrets) if (secret.length >= 4) out = out.split(secret).join('••••');
  return out;
}

async function previewPerson(bot: BotRecord, contact: { name: string; phone: string }) {
  const numbers = await flowNumbers(bot.id);
  const settings = numbers.find((item) => item.number.enabled)?.settings ?? numbers[0]?.settings ?? whatsappStoredSchema.parse({});
  return { settings, person: { to: null, userId: null, name: contact.name, phone: contact.phone, locale: bot.config.language === 'en' ? ('en' as const) : ('tr' as const) } };
}

export async function tryFlowRequestAction(botId: string, flowId: string, input: { definition: unknown; step: string; vars: Record<string, string> }): Promise<TriedRequest | Failure> {
  const user = await requireFeature('bots.try.live');
  const [bot, flow] = await Promise.all([botById(botId), flowById(botId, flowId)]);
  if (!bot || !flow) return { error: 'botflow.error.missing' };
  const parsed = tryRequestSchema.safeParse(input);
  if (!parsed.success) return { error: issueOf(parsed.error) };
  const { settings, person } = await previewPerson(bot, { name: 'Deniz Kaya', phone: '+905550000000' });
  const outcome = await requestPreview({ bot, settings, person, flow: { id: flow.id, name: flow.name, definition: parsed.data.definition }, stepId: parsed.data.step, vars: parsed.data.vars });
  if (!outcome) return { error: 'botflow.error.missing' };
  await audit('bots.flow.request.tried', { bot: bot.name, flow: flow.name, step: parsed.data.step, status: outcome.status, ok: outcome.ok }, { userId: user.id });
  const secrets = [...(await flowSecrets(botId)).values()];
  const text = hidden(outcome.text, secrets).slice(0, 20_000);
  let data: unknown = null;
  try {
    data = JSON.parse(hidden(JSON.stringify(outcome.data ?? null), secrets));
  } catch {
    data = text;
  }
  return { ok: outcome.ok, status: outcome.status, data, text, error: outcome.error ? hidden(outcome.error, secrets) : null, ms: outcome.ms };
}

const tryClaudeSchema = z.object({
  use: z.enum(CLAUDE_USES),
  instruction: z.string().max(4000),
  question: z.string().max(4000),
  options: z.array(z.object({ id: z.string().max(64), label: z.string().max(300), text: z.string().max(400) })).max(20),
});

export async function tryFlowClaudeAction(botId: string, input: z.input<typeof tryClaudeSchema>): Promise<{ text: string } | Failure> {
  const user = await requireFeature('bots.try');
  const bot = await botById(botId);
  if (!bot) return { error: 'bots.error.missing' };
  const parsed = tryClaudeSchema.safeParse(input);
  if (!parsed.success) return { error: 'bots.error.invalid' };
  const { use, instruction, question, options } = parsed.data;
  await audit('bots.flow.claude.tried', { bot: bot.name, use }, { userId: user.id });
  try {
    if (use === 'pick') {
      const picked = await flowPick({ bot, conversationId: '', instruction, question, options });
      return picked.ok ? { text: picked.choice } : { error: picked.error };
    }
    const answer = await flowAnswer({ bot, conversationId: '', person: 'Deniz Kaya', instruction, question, write: use === 'write' });
    return answer.error ? { error: answer.error } : { text: answer.text };
  } catch (error) {
    return { error: describeError(error) };
  }
}

const designFlowsSchema = z.object({
  prompt: z.string().trim().max(MAX_FLOW_PROMPT, 'botflow.claude.promptLong'),
  reference: z.string().max(MAX_DESIGN_REFERENCE, 'bots.design.error.reference').default(''),
  earlier: z.array(z.string().max(MAX_FLOW_PROMPT * 2)).max(MAX_DESIGN_TURNS).default([]),
  current: z.array(z.object({ id: z.string().min(1).max(64), form: flowFormSchema })).max(MAX_DESIGN_FLOWS).default([]),
  only: z.boolean().default(false),
  files: fileIdsSchema,
});

export async function designFlowsAction(botId: string, input: z.input<typeof designFlowsSchema>): Promise<Deferred<FlowDesignResult | { error: string }>> {
  const user = await requireFeature(['bots.flows.edit', 'bots.claude']);
  const bot = await botById(botId);
  if (!bot) return { error: 'bots.error.missing' };
  const parsed = designFlowsSchema.safeParse(input);
  if (!parsed.success) return { error: issueOf(parsed.error) };
  const { prompt, reference, earlier, current, only, files } = parsed.data;
  if (!prompt && !reference.trim() && !files.length) return { error: 'botflow.claude.promptMissing' };
  return settleOrDefer(user.id, async () => {
    const result = await withRequestFiles(files, { ownerId: user.id, place: 'bots', projectId: null }, (attached) => designFlows({ bot, userId: user.id, request: { prompt, reference, earlier, current, only }, files: attached, fallbackName: bot.name }));
    if ('error' in result) return result;
    await audit('bots.flow.designed', { bot: bot.name, flows: result.flows.filter((flow) => flow.returned).length, steps: result.flows.reduce((sum, flow) => sum + (flow.returned ? flow.form.definition.steps.length : 0), 0), revision: current.length > 0, model: result.model }, { userId: user.id });
    return result;
  });
}
