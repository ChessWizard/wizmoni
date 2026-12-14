import type { Prisma } from '@prisma/client';
import type { Coverage, DependencyRow, Resilience } from '@/core/planning/dependencies';
import { coverageOf, dependencyRows, readResilience } from '@/core/planning/dependencies';
import type { SystemModel } from '@/core/system/model';
import { prisma } from '@/services/db/client';
import { systemModel } from '@/services/system/model';
import { lastRunsByTarget } from './chaos';

export async function dependencyReport(projectId: string, model?: SystemModel): Promise<{ rows: DependencyRow[]; coverage: Coverage }> {
  const [graph, relations, runs] = await Promise.all([model ? Promise.resolve(model) : systemModel(projectId), prisma.relation.findMany({ where: { projectId }, select: { id: true, resilience: true } }), lastRunsByTarget(projectId)]);
  const declared = new Map(relations.map((relation) => [relation.id, readResilience(relation.resilience)]));
  const rows = dependencyRows(graph, declared, runs);
  return { rows, coverage: coverageOf(rows) };
}

export async function saveResilience(projectId: string, relationId: string, input: Resilience): Promise<boolean> {
  const result = await prisma.relation.updateMany({ where: { id: relationId, projectId }, data: { resilience: input as unknown as Prisma.InputJsonValue } });
  return result.count > 0;
}
