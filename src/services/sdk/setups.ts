import type { Prisma, SdkSetup } from '@prisma/client';
import type { SdkSetupRow, SdkSetupView, SetupContent, SubjectKind } from '@/core/sdk/setup';
import { SUBJECT_KINDS, readContent } from '@/core/sdk/setup';
import { prisma } from '@/services/db/client';

const MAX_LISTED = 500;

export interface SetupData {
  name: string;
  product: string;
  part: string;
  subject: { kind: SubjectKind; id: string } | null;
  version: string | null;
  content: SetupContent;
}

const kindOf = (value: string | null): SubjectKind | null => SUBJECT_KINDS.find((kind) => kind === value) ?? null;

type StoredRow = Omit<SdkSetup, 'content'>;

async function listed(rows: readonly StoredRow[]): Promise<SdkSetupRow[]> {
  const idsOf = (kind: SubjectKind) => [...new Set(rows.flatMap((row) => (row.subjectKind === kind && row.subjectId ? [row.subjectId] : [])))];
  const people = [...new Set(rows.flatMap((row) => row.updatedById ?? row.createdById ?? []))];
  const [bots, projects, users] = await Promise.all([
    prisma.bot.findMany({ where: { id: { in: idsOf('bot') } }, select: { id: true, name: true } }),
    prisma.project.findMany({ where: { id: { in: idsOf('project') } }, select: { id: true, name: true } }),
    prisma.user.findMany({ where: { id: { in: people } }, select: { id: true, name: true } }),
  ]);
  const names = new Map([...bots, ...projects].map((row) => [row.id, row.name]));
  return rows.map((row) => {
    const kind = kindOf(row.subjectKind);
    return {
      id: row.id,
      name: row.name,
      product: row.product,
      part: row.part,
      subject: kind && row.subjectId ? { kind, id: row.subjectId, name: names.get(row.subjectId) ?? null } : null,
      version: row.version,
      technology: row.technology,
      by: users.find((user) => user.id === (row.updatedById ?? row.createdById))?.name ?? null,
      updatedAt: row.updatedAt.getTime(),
    };
  });
}

export interface Viewer {
  /** Setups of bots are only for people who may see bots. */
  withBots: boolean;
}

const seenBy = ({ withBots }: Viewer): Prisma.SdkSetupWhereInput => (withBots ? {} : { OR: [{ subjectKind: null }, { NOT: { subjectKind: 'bot' } }] });

/** The saved setups without what is in them. */
export async function listSetups(viewer: Viewer): Promise<SdkSetupRow[]> {
  const rows = await prisma.sdkSetup.findMany({ where: seenBy(viewer), omit: { content: true }, orderBy: { updatedAt: 'desc' }, take: MAX_LISTED });
  return listed(rows);
}

async function viewOf(row: SdkSetup): Promise<SdkSetupView | null> {
  const [shown] = await listed([row]);
  return shown ? { ...shown, content: readContent(row.content) } : null;
}

export async function setupById(id: string, viewer: Viewer): Promise<SdkSetupView | null> {
  const row = await prisma.sdkSetup.findFirst({ where: { id, ...seenBy(viewer) } });
  return row ? viewOf(row) : null;
}

const technologyOf = ({ content, part }: Pick<SetupData, 'content' | 'part'>): string => (Object.keys(content.values).length || content.operation ? content.target.server : part === 'sessions' ? (content.target.session ?? '') : content.target.page);

export async function saveSetup(id: string | null, data: SetupData, userId: string, viewer: Viewer): Promise<SdkSetupView | null> {
  const row = {
    name: data.name,
    product: data.product,
    part: data.part,
    subjectKind: data.subject?.kind ?? null,
    subjectId: data.subject?.id ?? null,
    version: data.version,
    technology: technologyOf(data),
    content: data.content as unknown as Prisma.InputJsonValue,
    updatedById: userId,
  };
  if (!id) return viewOf(await prisma.sdkSetup.create({ data: { ...row, createdById: userId } }));
  const { count } = await prisma.sdkSetup.updateMany({ where: { id, ...seenBy(viewer) }, data: row });
  return count ? setupById(id, viewer) : null;
}

export async function renameSetup(id: string, name: string, userId: string, viewer: Viewer): Promise<boolean> {
  return (await prisma.sdkSetup.updateMany({ where: { id, ...seenBy(viewer) }, data: { name, updatedById: userId } })).count > 0;
}

export async function deleteSetup(id: string, viewer: Viewer): Promise<string | null> {
  const row = await prisma.sdkSetup.findFirst({ where: { id, ...seenBy(viewer) }, select: { name: true } });
  if (!row) return null;
  await prisma.sdkSetup.deleteMany({ where: { id } });
  return row.name;
}
