import type { ConsumesConfig, MemberKind, RelationConfig, RelationKind, RelationShape, ResourceKind } from '@/core/resources/kinds';
import { effectiveKind, isResourceKind, parseRelationConfig, RELATION_KINDS, relationKindsBetween, relationSchemaFor } from '@/core/resources/kinds';
import { prisma } from '@/services/db/client';
import { invalidateProjectGraph } from '@/services/incidents/graph';

/** The kind whose relations a resource takes: its own, or for a cluster its members'. */
function memberKindOf(row: { kind: string; config: unknown }): MemberKind {
  const memberKind = row.kind === 'cluster' ? ((row.config ?? {}) as { memberKind?: string }).memberKind : null;
  return effectiveKind(row.kind as ResourceKind, memberKind);
}

function toShape(row: { id: string; kind: string; fromId: string; toId: string; config: unknown }): RelationShape | null {
  if (!(RELATION_KINDS as readonly string[]).includes(row.kind)) return null;
  const kind = row.kind as RelationKind;
  const parsed = relationSchemaFor(kind).safeParse(row.config);
  return parsed.success ? { id: row.id, kind, fromId: row.fromId, toId: row.toId, config: parsed.data } : null;
}

export async function listRelations(projectId: string): Promise<RelationShape[]> {
  const rows = await prisma.relation.findMany({ where: { projectId }, orderBy: { createdAt: 'asc' } });
  return rows.map(toShape).filter((shape): shape is RelationShape => shape !== null);
}

export async function relationsOfWorker(workerId: string): Promise<RelationShape[]> {
  const rows = await prisma.relation.findMany({ where: { fromId: workerId } });
  return rows.map(toShape).filter((shape): shape is RelationShape => shape !== null);
}

export async function createRelation(
  projectId: string,
  input: { kind: RelationKind; fromId: string; toId: string; config: RelationConfig },
): Promise<RelationShape> {
  const [from, to] = await Promise.all([
    prisma.resource.findUnique({ where: { id: input.fromId } }),
    prisma.resource.findUnique({ where: { id: input.toId } }),
  ]);
  if (!from || !to || from.projectId !== projectId || to.projectId !== projectId) throw new Error('relation.error.project');
  if (from.id === to.id || !isResourceKind(from.kind) || !isResourceKind(to.kind) || !relationKindsBetween(memberKindOf(from), memberKindOf(to)).includes(input.kind)) {
    throw new Error('relation.error.kinds');
  }
  const config = parseRelationConfig(input.kind, input.config);
  if (input.kind === 'consumes' && (config as ConsumesConfig).mode === 'durable' && !(config as ConsumesConfig).consumer) {
    throw new Error('relation.error.consumer');
  }
  const row = await prisma.relation.create({
    data: { projectId, kind: input.kind, fromId: input.fromId, toId: input.toId, config },
  });
  invalidateProjectGraph(projectId);
  return toShape(row) as RelationShape;
}

export async function deleteRelation(id: string): Promise<void> {
  const row = await prisma.relation.delete({ where: { id } });
  invalidateProjectGraph(row.projectId);
}
