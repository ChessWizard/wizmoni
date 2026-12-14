import type { SavedView } from '@prisma/client';
import type { ViewInput } from '@/core/views/model';
import { MAX_VIEWS_PER_USER } from '@/core/views/model';
import { prisma } from '@/services/db/client';

export class ViewError extends Error {}

export interface ViewItem {
  id: string;
  name: string;
  path: string;
  search: string;
  shared: boolean;
  pinned: boolean;
  mine: boolean;
  owner: string;
  updatedAt: number;
}

export async function viewsFor(projectId: string, userId: string): Promise<ViewItem[]> {
  const rows = await prisma.savedView.findMany({
    where: { projectId, OR: [{ userId }, { shared: true }] },
    include: { user: { select: { name: true } } },
    orderBy: [{ pinned: 'desc' }, { name: 'asc' }],
    take: 500,
  });
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    path: row.path,
    search: row.search,
    shared: row.shared,
    pinned: row.pinned,
    mine: row.userId === userId,
    owner: row.user.name,
    updatedAt: row.updatedAt.getTime(),
  }));
}

export async function viewRow(projectId: string, id: string): Promise<SavedView | null> {
  return prisma.savedView.findFirst({ where: { id, projectId } });
}

export async function createView(projectId: string, userId: string, input: ViewInput): Promise<SavedView> {
  const count = await prisma.savedView.count({ where: { projectId, userId } });
  if (count >= MAX_VIEWS_PER_USER) throw new ViewError('views.error.tooMany');
  return prisma.savedView.create({ data: { projectId, userId, name: input.name, path: input.path, search: input.search, shared: input.shared, pinned: input.pinned } });
}

export async function updateView(projectId: string, id: string, input: ViewInput): Promise<SavedView> {
  const existing = await viewRow(projectId, id);
  if (!existing) throw new ViewError('views.error.missing');
  return prisma.savedView.update({ where: { id }, data: { name: input.name, path: input.path, search: input.search, shared: input.shared, pinned: input.pinned } });
}

export async function deleteView(projectId: string, id: string): Promise<SavedView | null> {
  const existing = await viewRow(projectId, id);
  if (!existing) return null;
  await prisma.savedView.delete({ where: { id } });
  return existing;
}
