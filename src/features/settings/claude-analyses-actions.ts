'use server';

import { revalidatePath } from 'next/cache';
import type { PeriodicAnalysis, PeriodicInput, PeriodicSettings } from '@/core/claude/periodic';
import { PERIODIC_ANALYSES, PERIODIC_LIMITS, periodicInputSchema } from '@/core/claude/periodic';
import { audit } from '@/services/audit/log';
import { projectRoles } from '@/services/auth/access';
import { requirePermission } from '@/services/auth/guard';
import type { PeriodicUsage } from '@/services/claude/periodic';
import { periodicUsage } from '@/services/claude/periodic';
import { prisma } from '@/services/db/client';
import { anthropicKey, periodicSettings, savePeriodicSettings } from '@/services/settings/settings';
import type { FormResult } from './actions';

export interface ClaudeAnalysesData {
  settings: PeriodicSettings;
  usage: PeriodicUsage[];
  projects: { id: string; name: string; resources: { id: string; name: string; kind: string }[] }[];
  hidden: Record<PeriodicAnalysis, number>;
  hasKey: boolean;
}

type Scope = { projectIds: string[]; resourceIds: string[] };

async function ownersOf(ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const rows = await prisma.resource.findMany({ where: { id: { in: ids } }, select: { id: true, projectId: true } });
  return new Map(rows.map((row) => [row.id, row.projectId]));
}

function split(scope: Scope, visible: Set<string>, owners: Map<string, string>): { shown: Scope; hidden: Scope } {
  const seen = (id: string) => visible.has(owners.get(id) ?? '');
  return {
    shown: { projectIds: scope.projectIds.filter((id) => visible.has(id)), resourceIds: scope.resourceIds.filter(seen) },
    hidden: { projectIds: scope.projectIds.filter((id) => !visible.has(id)), resourceIds: scope.resourceIds.filter((id) => !seen(id)) },
  };
}

function storedResourceIds(settings: PeriodicSettings): string[] {
  return [...new Set(PERIODIC_ANALYSES.flatMap((analysis) => settings[analysis].resourceIds))];
}

export async function loadClaudeAnalysesAction(): Promise<ClaudeAnalysesData> {
  const user = await requirePermission('configure');
  const [stored, usage, roles, key] = await Promise.all([periodicSettings(), periodicUsage(), projectRoles(user), anthropicKey()]);
  const visible = new Set(roles.keys());
  const [projects, owners] = await Promise.all([
    prisma.project.findMany({
      where: { id: { in: [...visible] } },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, resources: { where: { enabled: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, kind: true } } },
    }),
    ownersOf(storedResourceIds(stored)),
  ]);
  const settings: PeriodicSettings = { ...stored };
  const hidden = { system: 0, forecast: 0, whatif: 0 } as Record<PeriodicAnalysis, number>;
  for (const analysis of PERIODIC_ANALYSES) {
    const parts = split(stored[analysis], visible, owners);
    settings[analysis] = { ...stored[analysis], ...parts.shown };
    hidden[analysis] = parts.hidden.projectIds.length;
  }
  return { settings, usage, projects, hidden, hasKey: Boolean(key.key) };
}

export async function saveClaudeAnalysesAction(input: PeriodicInput): Promise<FormResult> {
  const user = await requirePermission('configure');
  const parsed = periodicInputSchema.safeParse(input);
  if (!parsed.success) {
    const model = parsed.error.issues.some((issue) => issue.message === 'claudeAnalyses.error.model');
    return { error: model ? 'claudeAnalyses.error.model' : 'form.error.invalid', detail: parsed.error.issues.map((issue) => issue.path.join('.')).join(', ') };
  }
  const [stored, roles] = await Promise.all([periodicSettings(), projectRoles(user)]);
  const visible = new Set(roles.keys());
  const projectIds = [...new Set(PERIODIC_ANALYSES.flatMap((analysis) => parsed.data[analysis].projectIds))];
  const resourceIds = [...new Set(PERIODIC_ANALYSES.flatMap((analysis) => parsed.data[analysis].resourceIds))];
  const owners = await ownersOf([...new Set([...resourceIds, ...storedResourceIds(stored)])]);
  if (projectIds.some((id) => !visible.has(id)) || resourceIds.some((id) => !visible.has(owners.get(id) ?? ''))) return { error: 'claudeAnalyses.error.unknown' };
  for (const analysis of PERIODIC_ANALYSES) {
    const item = parsed.data[analysis];
    if (item.projectIds.length && item.resourceIds.some((id) => !item.projectIds.includes(owners.get(id) ?? ''))) return { error: 'claudeAnalyses.error.resourceProject' };
  }
  const next: PeriodicInput = { ...parsed.data };
  for (const analysis of PERIODIC_ANALYSES) {
    const kept = split(stored[analysis], visible, owners).hidden;
    const item = parsed.data[analysis];
    next[analysis] = { ...item, projectIds: [...item.projectIds, ...kept.projectIds].slice(0, PERIODIC_LIMITS.ids), resourceIds: [...item.resourceIds, ...kept.resourceIds].slice(0, PERIODIC_LIMITS.ids) };
  }
  await savePeriodicSettings(next);
  await audit('settings.claudeAnalyses', parsed.data, { userId: user.id });
  revalidatePath('/', 'layout');
  return { ok: 'form.saved' };
}
