import { createHash } from 'node:crypto';
import type { BotAdviceStep } from '@prisma/client';
import type { FlowForm } from '@/core/botflow/model';
import { shapeOf } from '@/core/botflow/model';
import { MAX_DESIGN_TURNS } from '@/core/botflow/plan';
import type { AdvicePayload } from '@/core/bots/advice';
import { MAX_DESIGN_REFERENCE, clip } from '@/core/bots/design';
import type { OutsideMode } from '@/core/bots/model';
import type { EngineFile } from '@/core/files/claude';
import { FILE_LIMITS } from '@/core/files/model';
import { prisma } from '@/services/db/client';
import { engineFiles, filesOfAdvice } from '@/services/files/store';
import type { FlowDesignResult } from './flow-designer';
import { designFlows } from './flow-designer';
import { flowById } from './flows';
import { botById } from './repo';

export interface AdviceDraft {
  design: FlowDesignResult;
  earlier: string[];
  base: string;
}

export interface AdviceFlowRequest {
  prompt: string;
  reference: string;
  earlier: string[];
  current: { id: string; form: FlowForm }[];
  files: readonly EngineFile[];
  open: FlowForm | null;
}

export interface AdviceFlowView {
  bot: { id: string; name: string; timeZone: string; outside: OutsideMode };
  mode: { outside: OutsideMode; flowIntro: string; timeZone: string };
  flow: { id: string; form: FlowForm; revision: number } | null;
  brief: string;
  design: FlowDesignResult | null;
  earlier: string[];
  stale: boolean;
}

function shapeMark(form: FlowForm | null): string {
  return form ? createHash('sha256').update(JSON.stringify([form.name, form.description, shapeOf(form.definition)])).digest('hex') : '';
}

export function flowOrder(payload: AdvicePayload): { brief: string; name: string; lead: string } | null {
  const { input } = payload;
  if (input.kind === 'flow.create') return { brief: input.brief, name: input.name, lead: `The new flow is called "${input.name}".` };
  if (input.kind === 'flow.change') return { brief: input.brief, name: payload.flow?.name ?? '', lead: '' };
  return null;
}

async function material(adviceId: string): Promise<{ reference: string; files: EngineFile[] }> {
  const rows = await prisma.botAdviceMessage.findMany({ where: { adviceId, role: 'user' }, orderBy: { createdAt: 'asc' }, select: { id: true, content: true } });
  const attached = await filesOfAdvice(rows.map((row) => row.id));
  const picked: string[] = [];
  let size = 0;
  for (const file of rows.flatMap((row) => attached.get(row.id) ?? []).reverse()) {
    if (picked.length >= FILE_LIMITS.perMessage || size + file.size > FILE_LIMITS.message) continue;
    size += file.size;
    picked.unshift(file.id);
  }
  const said: string[] = [];
  let length = 0;
  for (const text of rows.map((row) => row.content.trim()).filter(Boolean).reverse()) {
    if (length + text.length > MAX_DESIGN_REFERENCE / 2) break;
    length += text.length;
    said.unshift(text);
  }
  return { reference: said.length ? `What the person wrote in the conversation that led to this request, oldest first:\n\n${said.map((text, index) => `${index + 1}. ${text}`).join('\n\n')}` : '', files: await engineFiles(picked) };
}

async function currentOf(payload: AdvicePayload, open: FlowForm | null): Promise<{ id: string; form: FlowForm; revision: number } | null> {
  if (!payload.bot || !payload.flow) return null;
  const record = await flowById(payload.bot.id, payload.flow.id);
  if (!record) return null;
  return { id: record.id, form: open ?? { name: record.name, description: record.description, definition: record.definition }, revision: record.revision };
}

export async function adviceFlow(step: BotAdviceStep, open: FlowForm | null): Promise<AdviceFlowView | { error: string }> {
  const payload = step.payload as unknown as AdvicePayload;
  const order = flowOrder(payload);
  const bot = payload.bot ? await botById(payload.bot.id) : null;
  if (!order || !bot) return { error: 'bots.error.missing' };
  const flow = await currentOf(payload, open);
  if (payload.flow && !flow) return { error: 'botflow.error.missing' };
  const draft = step.draft as unknown as AdviceDraft | null;
  const { outside, flowIntro, timeZone } = bot.config;
  const stale = Boolean(draft && draft.base !== shapeMark(flow?.form ?? null));
  return { bot: { id: bot.id, name: bot.name, timeZone, outside }, mode: { outside, flowIntro, timeZone }, flow, brief: order.brief, design: stale ? null : (draft?.design ?? null), earlier: stale ? [] : (draft?.earlier ?? []), stale };
}

export async function designAdviceFlow(step: BotAdviceStep, userId: string, request: AdviceFlowRequest): Promise<FlowDesignResult | { error: string }> {
  const payload = step.payload as unknown as AdvicePayload;
  const order = flowOrder(payload);
  const bot = payload.bot ? await botById(payload.bot.id) : null;
  if (!order || !bot) return { error: 'bots.error.missing' };
  const flow = await currentOf(payload, request.open);
  if (payload.flow && !flow) return { error: 'botflow.error.missing' };
  const prompt = request.prompt || (request.earlier.length ? '' : order.brief);
  const given = await material(step.adviceId);
  const design = await designFlows({
    bot,
    userId,
    request: {
      prompt: request.earlier.length ? prompt : [order.lead, prompt].filter(Boolean).join('\n\n'),
      reference: clip([given.reference, request.reference.trim()].filter(Boolean).join('\n\n'), MAX_DESIGN_REFERENCE),
      earlier: request.earlier,
      current: request.current.length || !flow ? request.current : [{ id: flow.id, form: flow.form }],
      only: Boolean(flow),
    },
    files: [...given.files, ...request.files].slice(-FILE_LIMITS.perMessage),
    fallbackName: order.name,
  });
  if ('error' in design) return design;
  const draft: AdviceDraft = { design, earlier: [...request.earlier, prompt].filter(Boolean).slice(-MAX_DESIGN_TURNS), base: shapeMark(flow?.form ?? null) };
  await prisma.botAdviceStep.update({ where: { id: step.id }, data: { draft: draft as object } });
  return design;
}
