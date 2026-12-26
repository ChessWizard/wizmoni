'use server';

import { randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { revalidatePath } from '@/services/panel/revalidate';
import { z } from 'zod';
import type { FlowAction, FlowCondition, FlowTrigger } from '@/core/flows/types';
import { ROLLBACK_FROM_TRIGGER, actionSchema, conditionSchema, isSloCondition, triggerSchema, usesAttackValues, usesDeployValues } from '@/core/flows/types';
import { readIndicator } from '@/core/slo/model';
import { prisma } from '@/services/db/client';
import { audit } from '@/services/audit/log';
import { requireAccess, requireFeature } from '@/services/auth/guard';
import type { FlowRunView } from '@/services/flows/history';
import { flowRunsPage } from '@/services/flows/history';
import { runFlow } from '@/services/flows/runner';

const flowSchema = z.object({
  name: z.string().trim().min(1).max(80),
  trigger: triggerSchema,
  condition: conditionSchema.nullable(),
  action: actionSchema,
  cooldownSec: z.number().int().min(0).max(86_400),
  dryRun: z.boolean(),
  enabled: z.boolean(),
});
export type FlowInput = z.input<typeof flowSchema>;

async function ownsTarget(projectId: string, action: FlowAction, trigger: FlowTrigger, condition: FlowCondition | null): Promise<string | null> {
  if ((trigger.type === 'regression' || trigger.type === 'deploy' || trigger.type === 'attack') && trigger.resourceIds.length) {
    const owned = await prisma.resource.count({ where: { projectId, id: { in: trigger.resourceIds } } });
    if (owned !== new Set(trigger.resourceIds).size) return 'flow.error.resource';
  }
  const plans = [...(trigger.type === 'scan' ? trigger.profileIds : []), ...(action.type === 'scan' && action.profileId ? [action.profileId] : [])];
  if (plans.length) {
    const owned = await prisma.securityScanProfile.count({ where: { projectId, id: { in: plans } } });
    if (owned !== new Set(plans).size) return 'flow.error.scanPlan';
  }
  if (trigger.type === 'scan' && action.type === 'scan') return 'flow.error.scanLoop';
  if (action.type === 'notify' && trigger.type !== 'attack' && usesAttackValues(action.message)) return 'flow.pipeline.needsAttack';
  if (condition && isSloCondition(condition)) {
    const slo = await prisma.slo.findFirst({ where: { id: condition.sloId, projectId }, select: { id: true } });
    if (!slo) return 'slo.error.missing';
  }
  if (action.type === 'slo_limit') {
    const slo = await prisma.slo.findFirst({ where: { id: action.sloId, projectId }, select: { indicator: true } });
    if (!slo) return 'slo.error.missing';
    if (readIndicator(slo.indicator)?.kind !== 'threshold') return 'slo.error.notThreshold';
    const source = await prisma.resource.findFirst({ where: { id: action.sourceId, projectId }, select: { id: true } });
    return source ? null : 'flow.error.resource';
  }
  if (action.type === 'pipeline') {
    if (!action.workflow) return 'delivery.dispatch.error.workflow';
    if (trigger.type !== 'deploy' && Object.values(action.inputs).some(usesDeployValues)) return 'flow.pipeline.needsDeploy';
    if (trigger.type !== 'attack' && Object.values(action.inputs).some(usesAttackValues)) return 'flow.pipeline.needsAttack';
    const repository = await prisma.codeRepository.findFirst({ where: { id: action.repositoryId, projectId }, select: { id: true } });
    return repository ? null : 'delivery.error.repository';
  }
  if (action.type === 'rollback') {
    if (action.linkId === ROLLBACK_FROM_TRIGGER) return trigger.type === 'regression' ? null : 'flow.rollback.needsRegression';
    const link = await prisma.repoLink.findFirst({ where: { id: action.linkId, projectId }, select: { id: true } });
    return link ? null : 'delivery.error.link';
  }
  return null;
}

export async function saveFlowAction(projectId: string, flowId: string | null, input: FlowInput): Promise<{ id: string } | { error: string }> {
  const user = await requireFeature('flows.manage', projectId, flowId ? { flow: flowId } : null);
  const parsed = flowSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'form.error.invalid' };
  const owned = await ownsTarget(projectId, parsed.data.action, parsed.data.trigger, parsed.data.condition);
  if (owned) return { error: owned };
  const data = {
    name: parsed.data.name,
    trigger: parsed.data.trigger,
    condition: parsed.data.condition ?? Prisma.DbNull,
    action: parsed.data.action,
    cooldownSec: parsed.data.cooldownSec,
    dryRun: parsed.data.dryRun,
    enabled: parsed.data.enabled,
  };
  const flow = flowId
    ? await prisma.flow.update({ where: { id: flowId }, data })
    : await prisma.flow.create({ data: { ...data, projectId, token: randomBytes(24).toString('base64url') } });
  await audit(flowId ? 'flow.updated' : 'flow.created', { name: flow.name, action: parsed.data.action.type, dryRun: flow.dryRun }, { projectId, userId: user.id });
  revalidatePath('/p', 'layout');
  return { id: flow.id };
}

export async function setFlowFlagAction(flowId: string, field: 'enabled' | 'dryRun', value: boolean): Promise<void> {
  const user = await requireFeature('flows.manage', { flow: flowId });
  const flow = await prisma.flow.update({ where: { id: flowId }, data: { [field]: value } });
  await audit('flow.flag', { name: flow.name, field, value }, { projectId: flow.projectId, userId: user.id });
  revalidatePath('/p', 'layout');
}

export async function runFlowNowAction(flowId: string): Promise<{ outcome: string; reasonKey: string; params: Record<string, string | number> } | null> {
  const user = await requireFeature('flows.run', { flow: flowId });
  const result = await runFlow(flowId, { type: 'manual', userId: user.id });
  revalidatePath('/p', 'layout');
  if (!result) return null;
  return { outcome: result.outcome, reasonKey: result.reasonKey, params: (result.detail.params ?? {}) as Record<string, string | number> };
}

export async function deleteFlowAction(flowId: string): Promise<void> {
  const user = await requireFeature('flows.manage', { flow: flowId });
  const flow = await prisma.flow.delete({ where: { id: flowId } });
  await audit('flow.deleted', { name: flow.name }, { projectId: flow.projectId, userId: user.id });
  revalidatePath('/p', 'layout');
}

export async function rotateFlowTokenAction(flowId: string): Promise<void> {
  const user = await requireFeature('flows.manage.tokens', { flow: flowId });
  const flow = await prisma.flow.update({ where: { id: flowId }, data: { token: randomBytes(24).toString('base64url') } });
  await audit('flow.token_rotated', { name: flow.name }, { projectId: flow.projectId, userId: user.id });
  revalidatePath('/p', 'layout');
}

const runsQuery = z.object({ flowId: z.string().min(1).max(64).nullable().default(null), cursor: z.string().min(1).max(512) });

export async function flowRunsAction(projectId: string, input: { flowId?: string | null; cursor: string }): Promise<{ items: FlowRunView[]; next: string | null }> {
  const parsed = runsQuery.parse(input);
  await requireAccess('flows', 'view', projectId, parsed.flowId ? { flow: parsed.flowId } : null);
  return flowRunsPage(projectId, { flowId: parsed.flowId, cursor: parsed.cursor });
}
