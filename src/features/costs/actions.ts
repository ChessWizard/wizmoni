'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import type { BillingSourceConfig } from '@/core/costs/billing';
import type { BudgetInput } from '@/core/costs/budgets';
import { budgetInputSchema } from '@/core/costs/budgets';
import type { CostSourceInput, CostSourceKind, ExplorerConfig, ManagementConfig } from '@/core/costs/clouds';
import { COST_SOURCE_KINDS, COST_SOURCE_SCHEMAS, SOURCE_CLOUD } from '@/core/costs/clouds';
import { dayAt } from '@/core/costs/query';
import { COST_SPLITS } from '@/core/costs/rates';
import type { CostSettingsInput } from '@/core/costs/settings';
import type { ResourceKind } from '@/core/resources/kinds';
import { costSettingsInput, volumeKeysFor } from '@/core/costs/settings';
import { describeError } from '@/core/format/errors';
import { cloudOfConnection } from '@/core/providers/registry';
import { audit } from '@/services/audit/log';
import { requireFeature } from '@/services/auth/guard';
import { deleteBudget, saveBudget } from '@/services/costs/budgets';
import { dismissSaving, restoreSaving, scanSavings } from '@/services/costs/savings';
import { writeCostSettings } from '@/services/costs/settings';
import { syncCostSource, testBillingSource, testCloudCosts } from '@/services/costs/sync';
import { prisma } from '@/services/db/client';

export type CostResult = { ok: string; detail?: string } | { error: string; detail?: string };

function invalid(error: z.ZodError): CostResult {
  const issue = error.issues[0];
  return { error: issue?.message?.startsWith('costs.') ? issue.message : 'costs.error.invalid', detail: issue ? `${issue.path.join('.')}: ${issue.message}` : undefined };
}

function refresh() {
  revalidatePath('/p/[slug]', 'layout');
}

async function readSource(projectId: string, kind: CostSourceKind, input: CostSourceInput) {
  const parsed = COST_SOURCE_SCHEMAS[kind].safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { name, credentialId, enabled, ...config } = parsed.data;
  const credential = await prisma.credential.findFirst({ where: { id: credentialId, projectId }, select: { kind: true } });
  if (cloudOfConnection(credential?.kind) !== SOURCE_CLOUD[kind]) return { error: `costs.error.credential.${SOURCE_CLOUD[kind]}` };
  return { name, credentialId, enabled, config };
}

const kindOf = (kind: string): CostSourceKind => COST_SOURCE_KINDS.find((item) => item === kind) ?? COST_SOURCE_KINDS[0];

export async function testCostSourceAction(projectId: string, kind: CostSourceKind, input: CostSourceInput): Promise<CostResult> {
  await requireFeature('costs.sources', projectId);
  const known = kindOf(kind);
  const source = await readSource(projectId, known, input);
  if (!('config' in source)) return source;
  try {
    if (known === 'gcp-billing-export') {
      const { bytes } = await testBillingSource(source.credentialId, source.config as BillingSourceConfig);
      return { ok: 'costs.source.testOk', detail: `${(bytes / 1024 ** 3).toFixed(2)} GB` };
    }
    const { day, total, currency, warning } = await testCloudCosts(known, source.credentialId, source.config as ExplorerConfig | ManagementConfig);
    return warning ? { error: 'costs.source.testPartly', detail: warning } : { ok: 'costs.source.testRead', detail: `${day}: ${total.toFixed(2)} ${currency}`.trim() };
  } catch (error) {
    return { error: 'costs.source.testFailed', detail: describeError(error) };
  }
}

export async function saveCostSourceAction(projectId: string, id: string | null, kind: CostSourceKind, input: CostSourceInput): Promise<CostResult> {
  const user = await requireFeature('costs.sources', projectId, id ? { costSource: id } : null);
  const current = id ? await prisma.costSource.findFirst({ where: { id, projectId }, select: { kind: true } }) : null;
  if (id && !current) return { error: 'costs.error.missing' };
  const known = kindOf(current?.kind ?? kind);
  const source = await readSource(projectId, known, input);
  if (!('config' in source)) return source;
  const data = { name: source.name, credentialId: source.credentialId, enabled: source.enabled, config: source.config };
  try {
    const saved = id
      ? await prisma.costSource.update({ where: { id, projectId }, data: { ...data, lastFullAt: null } })
      : await prisma.costSource.create({ data: { ...data, projectId, kind: known } });
    await audit(id ? 'costs.source.update' : 'costs.source.create', { name: saved.name, kind: known, ...('table' in source.config ? { table: source.config.table } : {}) }, { projectId, userId: user.id });
    if (saved.enabled) void syncCostSource(saved.id, 'full').catch(() => undefined);
    refresh();
    return { ok: 'costs.source.saved' };
  } catch (error) {
    return { error: 'costs.error.save', detail: describeError(error) };
  }
}

export async function deleteCostSourceAction(projectId: string, id: string): Promise<void> {
  const user = await requireFeature('costs.sources', projectId, id ? { costSource: id } : null);
  const source = await prisma.costSource.delete({ where: { id, projectId } });
  await audit('costs.source.delete', { name: source.name }, { projectId, userId: user.id });
  refresh();
}

export async function syncCostSourceAction(projectId: string, id: string, mode: 'recent' | 'full'): Promise<CostResult> {
  const user = await requireFeature('costs.sync', projectId, id ? { costSource: id } : null);
  const source = await prisma.costSource.findFirst({ where: { id, projectId }, select: { name: true } });
  if (!source) return { error: 'costs.error.missing' };
  const outcome = await syncCostSource(id, mode);
  await audit('costs.source.sync', { name: source.name, mode }, { projectId, userId: user.id });
  refresh();
  if (!outcome) return { error: 'costs.source.busy' };
  if (outcome.error) return { error: 'costs.source.syncFailed', detail: outcome.error };
  return { ok: 'costs.source.synced', detail: `${outcome.lines} · ${outcome.from} → ${outcome.to}` };
}

const daySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .nullable()
  .optional();

const rateSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    target: z.enum(['resource', 'connection', 'none']),
    resourceId: z.string().max(64).nullable().optional(),
    credentialId: z.string().max(64).nullable().optional(),
    monthly: z.number().min(0).max(100_000_000),
    currency: z
      .string()
      .trim()
      .regex(/^[A-Z]{3}$/, 'costs.error.currency'),
    split: z.enum(COST_SPLITS).default('equal'),
    startsOn: daySchema,
    endsOn: daySchema,
    note: z.string().trim().max(500).optional(),
  })
  .refine((value) => value.target !== 'resource' || Boolean(value.resourceId), { message: 'costs.error.rateTarget' })
  .refine((value) => value.target !== 'connection' || Boolean(value.credentialId), { message: 'costs.error.rateTarget' })
  .refine((value) => !value.startsOn || !value.endsOn || value.startsOn <= value.endsOn, { message: 'costs.error.rateDates' });
export type CostRateInput = z.input<typeof rateSchema>;

export async function saveCostRateAction(projectId: string, id: string | null, input: CostRateInput): Promise<CostResult> {
  const user = await requireFeature('costs.rates', projectId, id ? { costRate: id } : null);
  const parsed = rateSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const value = parsed.data;
  if (value.target === 'resource' && !(await prisma.resource.findFirst({ where: { id: value.resourceId ?? '', projectId }, select: { id: true } }))) return { error: 'costs.error.rateTarget' };
  if (value.target === 'connection' && !(await prisma.credential.findFirst({ where: { id: value.credentialId ?? '', projectId }, select: { id: true } }))) return { error: 'costs.error.rateTarget' };
  const data = {
    name: value.name,
    resourceId: value.target === 'resource' ? (value.resourceId ?? null) : null,
    credentialId: value.target === 'connection' ? (value.credentialId ?? null) : null,
    monthly: value.monthly,
    currency: value.currency,
    split: value.target === 'connection' ? value.split : 'equal',
    startsOn: value.startsOn ? new Date(dayAt(value.startsOn)) : null,
    endsOn: value.endsOn ? new Date(dayAt(value.endsOn)) : null,
    note: value.note || null,
  };
  if (id) await prisma.costRate.update({ where: { id, projectId }, data });
  else await prisma.costRate.create({ data: { ...data, projectId } });
  await audit(id ? 'costs.rate.update' : 'costs.rate.create', { name: value.name, monthly: value.monthly, currency: value.currency }, { projectId, userId: user.id });
  refresh();
  return { ok: 'costs.rate.saved' };
}

export async function deleteCostRateAction(projectId: string, id: string): Promise<void> {
  const user = await requireFeature('costs.rates', projectId, id ? { costRate: id } : null);
  const rate = await prisma.costRate.delete({ where: { id, projectId } });
  await audit('costs.rate.delete', { name: rate.name }, { projectId, userId: user.id });
  refresh();
}

export async function assignCostAction(projectId: string, key: string, resourceId: string): Promise<void> {
  const user = await requireFeature('costs.rates', projectId);
  const parsedKey = z.string().trim().min(1).max(1000).parse(key);
  const resource = await prisma.resource.findFirst({ where: { id: resourceId, projectId }, select: { id: true, name: true } });
  if (!resource) throw new Error('costs.error.rateTarget');
  const sources = await prisma.costSource.findMany({ where: { projectId }, select: { id: true } });
  for (const source of sources) {
    await prisma.costAssignment.upsert({ where: { sourceId_key: { sourceId: source.id, key: parsedKey } }, create: { projectId, sourceId: source.id, key: parsedKey, resourceId }, update: { resourceId } });
  }
  await audit('costs.assign', { key: parsedKey, resource: resource.name }, { projectId, userId: user.id });
  refresh();
}

export async function unassignCostAction(projectId: string, key: string): Promise<void> {
  const user = await requireFeature('costs.rates', projectId);
  await prisma.costAssignment.deleteMany({ where: { projectId, key } });
  await audit('costs.unassign', { key }, { projectId, userId: user.id });
  refresh();
}

export async function saveBudgetAction(projectId: string, id: string | null, input: BudgetInput): Promise<CostResult> {
  const user = await requireFeature('costs.budgets.manage', projectId, id ? { budget: id } : null);
  const parsed = budgetInputSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const saved = await saveBudget(projectId, id, parsed.data);
  if ('error' in saved) return { error: saved.error };
  await audit(id ? 'costs.budget.update' : 'costs.budget.create', { name: parsed.data.name, amount: parsed.data.amount, currency: parsed.data.currency, scope: parsed.data.scope, thresholds: parsed.data.thresholds }, { projectId, userId: user.id });
  refresh();
  return { ok: 'costs.budget.saved' };
}

export async function deleteBudgetAction(projectId: string, id: string): Promise<CostResult> {
  const user = await requireFeature('costs.budgets.manage', projectId, id ? { budget: id } : null);
  const removed = await deleteBudget(projectId, id);
  if (!removed) return { error: 'costs.error.missing' };
  await audit('costs.budget.delete', { name: removed.name }, { projectId, userId: user.id });
  refresh();
  return { ok: 'costs.budget.deleted' };
}

export async function saveCostSettingsAction(projectId: string, input: CostSettingsInput): Promise<CostResult> {
  const user = await requireFeature('costs.settings', projectId);
  const parsed = costSettingsInput.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const volume = parsed.data.volume;
  if (volume) {
    const resource = await prisma.resource.findFirst({ where: { id: volume.resourceId, projectId }, select: { kind: true } });
    if (!resource || !volumeKeysFor(resource.kind as ResourceKind).includes(volume.key)) return { error: 'costs.unit.error.source' };
  }
  await writeCostSettings(projectId, parsed.data);
  await audit('costs.settings', { volume: volume ? `${volume.resourceId}:${volume.key}` : null, anomalyAlerts: parsed.data.anomalyAlerts, idleDays: parsed.data.idleDays }, { projectId, userId: user.id });
  refresh();
  return { ok: 'costs.settings.saved' };
}

export async function scanSavingsAction(projectId: string): Promise<CostResult> {
  const user = await requireFeature('costs.savings.act', projectId);
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { id: true } });
  if (!project) return { error: 'costs.error.missing' };
  const outcome = await scanSavings(projectId);
  if (!outcome) return { error: 'costs.savings.busy' };
  await audit('costs.savings.scan', { found: outcome.found, accounts: outcome.accounts, errors: outcome.errors.length }, { projectId, userId: user.id });
  refresh();
  if (outcome.errors.length && !outcome.accounts.length && outcome.found === 0) return { error: 'costs.savings.scanFailed', detail: outcome.errors.map((error) => `${error.account}: ${error.message}`).join('\n') };
  return { ok: 'costs.savings.scanned', detail: String(outcome.found) };
}

export async function dismissSavingAction(projectId: string, id: string, note: string): Promise<CostResult> {
  const user = await requireFeature('costs.savings.act', projectId, id ? { saving: id } : null);
  const text = z.string().trim().max(500).safeParse(note);
  if (!text.success) return { error: 'costs.savings.error.note' };
  const row = await dismissSaving(projectId, id, user.name || user.email, text.data || null);
  if (!row) return { error: 'costs.error.missing' };
  await audit('costs.savings.dismiss', { name: row.name, note: text.data || null }, { projectId, userId: user.id });
  refresh();
  return { ok: 'costs.savings.dismissed' };
}

export async function restoreSavingAction(projectId: string, id: string): Promise<CostResult> {
  const user = await requireFeature('costs.savings.act', projectId, id ? { saving: id } : null);
  const row = await restoreSaving(projectId, id);
  if (!row) return { error: 'costs.error.missing' };
  await audit('costs.savings.restore', { name: row.name }, { projectId, userId: user.id });
  refresh();
  return { ok: 'costs.savings.restored' };
}
