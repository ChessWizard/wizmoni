import { z } from 'zod';
import { validShape } from '../workers/quantity';
import { SEVERITIES } from '../rules/types';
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

export const conditionSchema = z.object({
  resourceId: z.string().min(1),
  metric: z.string().min(1),
  op: z.enum(OPERATORS),
  value: z.number(),
  forSec: z.number().min(0).max(86_400).default(0),
});
export type FlowCondition = z.infer<typeof conditionSchema>;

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
      type: z.literal('resize'),
      workerId: z.string().min(1),
      cpu: z.string().trim().min(1),
      memory: z.string().trim().min(1),
    })
    .refine((action) => validShape(action), { message: 'CPU as cores or millicores, memory of at least 64Mi' }),
]);
export type FlowAction = z.infer<typeof actionSchema>;
export type FlowActionType = FlowAction['type'];

export const FLOW_OUTCOMES = ['SKIPPED', 'DRY_RUN', 'ACTED', 'FAILED'] as const;
export type FlowOutcomeName = (typeof FLOW_OUTCOMES)[number];
