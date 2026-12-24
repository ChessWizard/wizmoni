import { z } from 'zod';
import { DAY_MS, addMonths, dayEnd, dayOf, dayStart, daysUntil, isDay } from './dates';
import type { Entitlement } from './release';

export const LICENCE_STATES = ['waiting', 'active', 'expiring', 'expired', 'replaced', 'withdrawn'] as const;
export type LicenceState = (typeof LICENCE_STATES)[number];

export const REMIND_DAYS = [60, 30, 7, 0] as const;
export const WARN_DAYS = 60;

export interface LicenceDates {
  state: string;
  startsAt: number;
  expiresAt: number | null;
  updatesUntil: number | null;
}

export function licenceState(licence: LicenceDates, now: number): LicenceState {
  if (licence.state === 'replaced' || licence.state === 'withdrawn') return licence.state;
  if (now < licence.startsAt) return 'waiting';
  if (licence.expiresAt === null) return 'active';
  if (now > licence.expiresAt) return 'expired';
  return licence.expiresAt - now <= WARN_DAYS * DAY_MS ? 'expiring' : 'active';
}

export function licenceValid(licence: LicenceDates, now: number): boolean {
  const state = licenceState(licence, now);
  return state === 'active' || state === 'expiring';
}

export function entitlementOf(licence: LicenceDates | null, now: number): Entitlement {
  return licence && licenceValid(licence, now) ? { valid: true, until: licence.updatesUntil } : { valid: false, until: null };
}

function threshold(endsAt: number, now: number): number | null {
  const left = daysUntil(endsAt, now);
  return [...REMIND_DAYS].reverse().find((days) => left <= days) ?? null;
}

export function reminderDue(endsAt: number | null, told: number | null, now: number): number | null {
  if (endsAt === null) return null;
  const due = threshold(endsAt, now);
  return due !== null && (told === null || due < told) ? due : null;
}

export function toldAtIssue(endsAt: number | null, now: number): number | null {
  return endsAt === null ? null : threshold(endsAt, now);
}

export const LIMIT_KEY = /^[A-Za-z][A-Za-z0-9_.-]{0,59}$/;

export const limitSchema = z.object({
  key: z.string().trim().regex(LIMIT_KEY, 'products.error.limitKey'),
  value: z.number('products.error.limitValue').int('products.error.limitValue').min(0, 'products.error.limitValue').max(1_000_000_000_000, 'products.error.limitValue'),
});
export type LicenceLimit = z.infer<typeof limitSchema>;

const limits = z
  .array(limitSchema)
  .max(40, 'products.error.limitCount')
  .default([])
  .refine((items) => new Set(items.map((item) => item.key)).size === items.length, 'products.error.limitTwice');
const features = z
  .array(z.string().trim().regex(LIMIT_KEY, 'products.error.featureKey'))
  .max(60, 'products.error.featureCount')
  .default([])
  .transform((items) => [...new Set(items)]);
const servers = z.number('onprem.error.servers').int('onprem.error.servers').min(1, 'onprem.error.servers').max(10_000, 'onprem.error.servers').nullable().default(null);

export const planSchema = z.object({
  key: z.string().trim().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'products.error.planKey').max(48, 'products.error.planKey'),
  name: z.string().trim().min(1, 'products.error.planName').max(60, 'products.error.planName'),
  months: z.number('products.error.planMonths').int('products.error.planMonths').min(1, 'products.error.planMonths').max(120, 'products.error.planMonths').nullable().default(12),
  updatesMonths: z.number('products.error.planMonths').int('products.error.planMonths').min(1, 'products.error.planMonths').max(120, 'products.error.planMonths').nullable().default(12),
  servers,
  limits,
  features,
});
export type LicencePlan = z.infer<typeof planSchema>;

export const plansSchema = z
  .array(planSchema)
  .max(30, 'products.error.planCount')
  .refine((plans) => new Set(plans.map((plan) => plan.key)).size === plans.length, 'products.error.planTwice');

export function plansOf(value: unknown): LicencePlan[] {
  const parsed = plansSchema.safeParse(value);
  return parsed.success ? parsed.data : [];
}

export const licenceInputSchema = z
  .object({
    plan: z.string().trim().max(48).default(''),
    contract: z.string().trim().max(120, 'onprem.error.contract').default(''),
    startsOn: z.string().refine(isDay, 'onprem.error.startsOn'),
    expiresOn: z.string().refine(isDay, 'onprem.error.expiresOn').nullable(),
    updatesOn: z.string().refine(isDay, 'onprem.error.updatesOn').nullable(),
    servers,
    serverIds: z.array(z.string().max(40)).max(200).default([]),
    limits,
    features,
  })
  .refine((input) => !input.expiresOn || input.expiresOn >= input.startsOn, { error: 'onprem.error.expiresBefore', path: ['expiresOn'] })
  .refine((input) => !input.updatesOn || input.updatesOn >= input.startsOn, { error: 'onprem.error.updatesBefore', path: ['updatesOn'] });
export type LicenceInput = z.infer<typeof licenceInputSchema>;

export function suggestedDates(plan: Pick<LicencePlan, 'months' | 'updatesMonths'> | null, startsOn: string): { expiresOn: string | null; updatesOn: string | null } {
  const until = (months: number | null) => (months === null ? null : dayOf(dayStart(addMonths(startsOn, months)) - DAY_MS));
  return plan ? { expiresOn: until(plan.months), updatesOn: until(plan.updatesMonths) } : { expiresOn: until(12), updatesOn: until(12) };
}

export function renewalBase(endsAt: number | null, startsOn: string): string {
  if (endsAt === null) return startsOn;
  const next = dayOf(endsAt + DAY_MS);
  return next > startsOn ? next : startsOn;
}

export interface CurrentTerm {
  state: LicenceState;
  startsAt: number;
  expiresAt: number | null;
}

export interface RenewalTerm {
  startsOn: string;
  countFrom: string;
  gap: boolean;
}

export function renewalTerm(current: CurrentTerm | null, today: string, startsOn?: string): RenewalTerm {
  const started = current !== null && (current.state === 'active' || current.state === 'expiring');
  const first = startsOn ?? (current?.state === 'waiting' ? dayOf(current.startsAt) : today);
  return { startsOn: first, countFrom: renewalBase(started ? current.expiresAt : null, first), gap: started && first > today };
}

export interface LicencePayload {
  iss: string;
  sub: string;
  jti: string;
  iat: number;
  customer: string;
  plan: string;
  contract?: string;
  starts: string;
  expires: string | null;
  updatesUntil: string | null;
  servers: number | null;
  machines: string[];
  limits: Record<string, number>;
  features: string[];
}

export function licencePayload(source: {
  product: string;
  installation: string;
  serial: string;
  customer: string;
  issuedAt: number;
  input: LicenceInput;
  machines: string[];
}): LicencePayload {
  const { input } = source;
  return {
    iss: source.product,
    sub: source.installation,
    jti: source.serial,
    iat: Math.floor(source.issuedAt / 1000),
    customer: source.customer,
    plan: input.plan,
    ...(input.contract ? { contract: input.contract } : {}),
    starts: `${input.startsOn}T00:00:00Z`,
    expires: input.expiresOn ? `${input.expiresOn}T23:59:59Z` : null,
    updatesUntil: input.updatesOn ? `${input.updatesOn}T23:59:59Z` : null,
    servers: input.servers,
    machines: source.machines,
    limits: Object.fromEntries(input.limits.map((limit) => [limit.key, limit.value])),
    features: input.features,
  };
}

export function licenceDates(input: Pick<LicenceInput, 'startsOn' | 'expiresOn' | 'updatesOn'>): { startsAt: Date; expiresAt: Date | null; updatesUntil: Date | null } {
  return { startsAt: new Date(dayStart(input.startsOn)), expiresAt: input.expiresOn ? new Date(dayEnd(input.expiresOn)) : null, updatesUntil: input.updatesOn ? new Date(dayEnd(input.updatesOn)) : null };
}
