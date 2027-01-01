'use server';

import { z } from 'zod';
import { isRepairId, repairFacts } from '@/core/cloudsec/repairs';
import { audit } from '@/services/audit/log';
import { requireFeature } from '@/services/auth/guard';
import type { RepairRow } from '@/services/cloudsec';
import { acceptIssue, reopenIssue, repairIssue, undoRepair } from '@/services/cloudsec';
import { revalidatePath } from '@/services/panel/revalidate';
import type { CloudFailure } from './cloud-failure';
import { cloudFailure } from './cloud-failure';

const ACCEPT_DAYS = [30, 90, 180, 365] as const;

export type CloudActionResult = CloudFailure | { ok: string; params: Record<string, string | number> };

const accountField = z.string().min(3).max(300);
const issueField = z.string().min(3).max(2_000);
const repairSchema = z.object({ account: accountField, issue: issueField, repair: z.string().refine(isRepairId), sources: z.array(z.string().max(60)).max(100).default([]) });
const acceptSchema = z.object({ account: accountField, issue: issueField, note: z.string().trim().min(3, 'security.accept.error.note').max(500), days: z.number().nullable() });

const shownName = ({ repair, name }: Pick<RepairRow, 'repair' | 'name'>): string => (repairFacts(repair).words === 'guard.on' ? `msg:cloudsec.guard.${name}.title` : name);
const refresh = (): void => revalidatePath('/p', 'layout');

export async function repairCloudAction(projectId: string, input: unknown): Promise<CloudActionResult> {
  const user = await requireFeature('security.cloud.change', projectId);
  const parsed = repairSchema.safeParse(input);
  if (!parsed.success) return { error: 'form.error.invalid' };
  const { repair, sources } = parsed.data;
  try {
    const row = await repairIssue(projectId, { ...parsed.data, by: user.name || user.email });
    await audit('security.cloud.repair', { cloud: row.cloud, account: row.account, region: row.region, repair: row.repair, name: row.name, sources }, { projectId, userId: user.id });
    refresh();
    return { ok: `cloudsec.fix.${repairFacts(row.repair).words}.done`, params: { name: shownName(row) } };
  } catch (error) {
    return cloudFailure(error, repair);
  }
}

export async function undoCloudAction(projectId: string, id: string): Promise<CloudActionResult> {
  const user = await requireFeature('security.cloud.change', projectId);
  try {
    const row = await undoRepair(projectId, z.string().max(60).parse(id), user.name || user.email);
    await audit('security.cloud.undo', { cloud: row.cloud, account: row.account, region: row.region, repair: row.repair, name: row.name }, { projectId, userId: user.id });
    refresh();
    return { ok: 'cloudsec.undo.done', params: { name: shownName(row) } };
  } catch (error) {
    return cloudFailure(error);
  }
}

export async function acceptCloudAction(projectId: string, input: unknown): Promise<CloudActionResult> {
  const user = await requireFeature('security.findings', projectId);
  const parsed = acceptSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message.startsWith('security.') ? parsed.error.issues[0].message : 'form.error.invalid' };
  const { days, note } = parsed.data;
  if (days !== null && !(ACCEPT_DAYS as readonly number[]).includes(days)) return { error: 'form.error.invalid' };
  try {
    const { name } = await acceptIssue(projectId, { ...parsed.data, by: user.name || user.email });
    await audit('security.cloud.accept', { name, days, note }, { projectId, userId: user.id });
    refresh();
    return { ok: 'cloudsec.accept.done', params: { name } };
  } catch (error) {
    return cloudFailure(error);
  }
}

export async function reopenCloudAction(projectId: string, id: string): Promise<CloudActionResult> {
  const user = await requireFeature('security.findings', projectId);
  try {
    const { name } = await reopenIssue(projectId, z.string().max(60).parse(id), user.name || user.email);
    await audit('security.cloud.reopen', { name }, { projectId, userId: user.id });
    refresh();
    return { ok: 'cloudsec.accept.reopened', params: { name } };
  } catch (error) {
    return cloudFailure(error);
  }
}
