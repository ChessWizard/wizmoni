import type { Prisma } from '@prisma/client';
import type { CostSettings, SavingsScan } from '@/core/costs/settings';
import { readCostSettings } from '@/core/costs/settings';
import { prisma } from '@/services/db/client';

export async function costSettings(projectId: string): Promise<CostSettings> {
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { costSettings: true } });
  return readCostSettings(project?.costSettings);
}

export async function writeCostSettings(projectId: string, patch: Partial<CostSettings>): Promise<CostSettings> {
  const current = await costSettings(projectId);
  const next = readCostSettings({ ...current, ...patch });
  await prisma.project.update({ where: { id: projectId }, data: { costSettings: next as unknown as Prisma.InputJsonValue } });
  return next;
}

export async function recordScan(projectId: string, scan: SavingsScan): Promise<void> {
  await writeCostSettings(projectId, { lastScan: scan });
}
