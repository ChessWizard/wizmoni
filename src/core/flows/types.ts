import { z } from 'zod';
import { validShape } from '../workers/quantity';
import { SEVERITIES } from '../rules/types';
import { ATTACK_GROUPS, ATTACK_STAGES } from '../security/attacks';
import { BLOCK_HOURS_MAX } from '../security/blocks';
import { isTimeZone, parseCron } from './cron';
import { GIT_REF, inputsSchema } from '../delivery/model';

/**
 * A flow is "when this happens, and while that holds, do this". The trigger decides when
 * the flow is looked at, the condition whether it acts, the action what it changes.
 */
export const triggerSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('interval'), everySec: z.number().int().min(15).max(86_400) }),
  z.object({
    type: z.literal('finding'),
    ruleKeys: z.array(z.string()).default([]),
    minSeverity: z.enum(SEVERITIES).default('WARN'),
  }),
  z.object({ type: z.literal('external') }),
  z.object({ type: z.literal('regression'), resourceIds: z.array(z.string().min(1)).max(50).default([]) }),
  z.object({ type: z.literal('deploy'), resourceIds: z.array(z.string().min(1)).max(50).default([]) }),
  z.object({
    type: z.literal('attack'),
    groups: z.array(z.enum(ATTACK_GROUPS)).default([]),
    minSeverity: z.enum(SEVERITIES).default('WARN'),
    minStage: z.enum(ATTACK_STAGES).default('attempt'),
    resourceIds: z.array(z.string().min(1)).max(50).default([]),
  }),
  z.object({
    type: z.literal('scan'),
    profileIds: z.array(z.string().min(1)).max(50).default([]),
    minSeverity: z.enum(SEVERITIES).default('CRIT'),
  }),
  z.object({
    type: z.literal('schedule'),
    cron: z.string().trim().refine((value) => parseCron(value) !== null, { message: 'Not a five-field cron expression' }),
    timeZone: z.string().trim().default('UTC').refine(isTimeZone, { message: 'Unknown time zone' }),
  }),
]);
export type FlowTrigger = z.infer<typeof triggerSchema>;

export const ROLLBACK_FROM_TRIGGER = '@regressed';

export const OPERATORS = ['>', '>=', '<', '<=', '==', '!='] as const;
export type Operator = (typeof OPERATORS)[number];

export const metricConditionSchema = z.object({
  kind: z.literal('metric').optional(),
  resourceId: z.string().min(1),
  metric: z.string().min(1),
  op: z.enum(OPERATORS),
  value: z.number(),
  forSec: z.number().min(0).max(86_400).default(0),
});
export type MetricCondition = z.infer<typeof metricConditionSchema>;

export const sloConditionSchema = z.object({
  kind: z.literal('slo'),
  sloId: z.string().min(1),
  minRemainingPct: z.number().min(-1_000).max(100).default(50),
});
export type SloCondition = z.infer<typeof sloConditionSchema>;

export const conditionSchema = z.union([sloConditionSchema, metricConditionSchema]);
export type FlowCondition = z.infer<typeof conditionSchema>;

export function isSloCondition(condition: FlowCondition): condition is SloCondition {
  return condition.kind === 'slo';
}

export const DEPLOY_FIELDS = ['version', 'revision', 'image', 'resource'] as const;
export type DeployField = (typeof DEPLOY_FIELDS)[number];
export type DeployValues = Record<DeployField, string>;
const DEPLOY_PLACEHOLDER = /\{\{\s*deploy\.([a-z]+)\s*\}\}/g;

export function usesDeployValues(text: string): boolean {
  return [...text.matchAll(DEPLOY_PLACEHOLDER)].length > 0;
}

export function fillDeployValues(text: string, values: DeployValues): string {
  return text.replace(DEPLOY_PLACEHOLDER, (whole, field: string) => ((DEPLOY_FIELDS as readonly string[]).includes(field) ? values[field as DeployField] : whole));
}

export const ATTACK_FIELDS = ['type', 'resource', 'severity', 'stage', 'requests', 'addresses', 'sources', 'link'] as const;
export type AttackField = (typeof ATTACK_FIELDS)[number];
export type AttackValues = Record<AttackField, string>;
const ATTACK_PLACEHOLDER = /\{\{\s*attack\.([a-z]+)\s*\}\}/g;

export function usesAttackValues(text: string): boolean {
  return [...text.matchAll(ATTACK_PLACEHOLDER)].length > 0;
}

export function fillAttackValues(text: string, values: AttackValues): string {
  return text.replace(ATTACK_PLACEHOLDER, (whole, field: string) => ((ATTACK_FIELDS as readonly string[]).includes(field) ? values[field as AttackField] : whole));
}

export const actionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('scale_fixed'),
    workerId: z.string().min(1),
    instances: z.number().int().min(0).max(1_000),
  }),
  z.object({
    type: z.literal('scale_auto'),
    workerId: z.string().min(1),
    relationId: z.string().min(1),
    targetUtilization: z.number().min(0.1).max(1).default(0.7),
    min: z.number().int().min(0).max(1_000).default(1),
    max: z.number().int().min(1).max(1_000).default(10),
    maxStep: z.number().int().min(1).max(100).default(2),
    drainSec: z.number().int().min(30).max(86_400).default(300),
    scaleDownAfterSec: z.number().int().min(0).max(86_400).default(600),
  }),
  z.object({
    type: z.literal('notify'),
    severity: z.enum(SEVERITIES).default('WARN'),
    message: z.string().trim().min(1).max(500),
  }),
  z.object({ type: z.literal('webhook'), url: z.url() }),
  z.object({ type: z.literal('backup'), policyId: z.string().min(1) }),
  z.object({
    type: z.literal('pipeline'),
    repositoryId: z.string().min(1),
    workflow: z.string().trim().min(1).max(300),
    ref: z
      .string()
      .trim()
      .max(200)
      .refine((value) => !value || GIT_REF.test(value), { message: 'delivery.error.ref' })
      .transform((value) => value || null)
      .nullable()
      .default(null),
    inputs: inputsSchema,
  }),
  z.object({ type: z.literal('rollback'), linkId: z.string().min(1) }),
  z
    .object({
      type: z.literal('slo_limit'),
      sloId: z.string().min(1),
      sourceId: z.string().min(1),
      key: z.string().trim().min(1).max(200),
      windowSec: z.number().int().min(60).max(86_400).default(900),
      factor: z.number().positive().max(1_000_000).default(60),
      min: z.number().finite().default(10),
      max: z.number().finite().default(120),
      minChangePct: z.number().min(0).max(1_000).default(20),
      fallback: z.number().finite().nullable().default(null),
    })
    .refine((action) => action.min <= action.max, { message: 'flow.sloLimit.error.range' }),
  z
    .object({
      type: z.literal('resize'),
      workerId: z.string().min(1),
      cpu: z.string().trim().min(1),
      memory: z.string().trim().min(1),
    })
    .refine((action) => validShape(action), { message: 'CPU as cores or millicores, memory of at least 64Mi' }),
  z.object({
    type: z.literal('block'),
    hours: z.number().int().min(0).max(BLOCK_HOURS_MAX).nullable().default(null),
    minRequests: z.number().int().min(1).max(1_000_000).default(20),
    most: z.number().int().min(1).max(50).default(10),
    placeIds: z.array(z.string().min(1).max(60)).min(1, 'flow.block.pickOne').max(20).optional(),
  }),
  z.object({ type: z.literal('scan'), profileId: z.string().max(64).default('') }),
]);
export type FlowAction = z.infer<typeof actionSchema>;
export type FlowActionType = FlowAction['type'];

export const FLOW_OUTCOMES = ['SKIPPED', 'DRY_RUN', 'ACTED', 'FAILED'] as const;
export type FlowOutcomeName = (typeof FLOW_OUTCOMES)[number];
