import type { BotActionItem, BotChannel, BotMeeting, BotUtterance } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { maskPersonal } from '@/core/bots/mask';
import type { MeetBackend, MeetingMode, MeetingStatus, ReportStatus, UtteranceKind } from '@/core/meet/model';
import { REPORT_STALE_MS, foldText, meetSettingsSchema } from '@/core/meet/model';
import type { StoredMessage } from '@/core/bots/stores/model';
import type { MeetingReport, StoredReport } from '@/core/meet/report';
import { storedReportSchema } from '@/core/meet/report';
import { recordEvent } from '@/services/api/events';
import { prisma } from '@/services/db/client';
import { channelSettings } from './channels';
import { masksPersonal } from './repo';
import type { Unread } from './stores/read';
import { StoreUnreachable, wholeTalk } from './stores/read';

export type MeetingWithChannel = BotMeeting & { channel: BotChannel | null };

export async function createMeeting(data: { botId: string; channelId: string; meetingUrl: string; title: string; mode: MeetingMode; projectId: string | null; joinAt: Date | null; status: MeetingStatus; createdById: string | null }): Promise<BotMeeting> {
  return prisma.botMeeting.create({ data });
}

export async function attachExternal(id: string, externalId: string, status: MeetingStatus | null): Promise<void> {
  await prisma.botMeeting.update({ where: { id }, data: { externalId, ...(status ? { status } : {}) } });
}

export async function removeMeetingRow(id: string): Promise<void> {
  await prisma.botMeeting.deleteMany({ where: { id } });
}

export async function meetingById(id: string): Promise<MeetingWithChannel | null> {
  return prisma.botMeeting.findUnique({ where: { id }, include: { channel: true } });
}

export async function botMeeting(botId: string, id: string): Promise<MeetingWithChannel | null> {
  const row = await meetingById(id);
  return row && row.botId === botId ? row : null;
}

export async function meetingForEvent(externalId: string, meetingId: string | null): Promise<MeetingWithChannel | null> {
  if (meetingId) {
    const row = await meetingById(meetingId);
    if (row && row.externalId === externalId) return row;
  }
  return prisma.botMeeting.findFirst({ where: { externalId }, include: { channel: true }, orderBy: { createdAt: 'desc' } });
}

async function tellMeeting(row: Pick<BotMeeting, 'id' | 'botId'> | null | undefined): Promise<void> {
  if (row?.botId) await recordEvent({ type: 'meeting.updated', botId: row.botId, channel: 'meet', subjectId: row.id });
}

export async function updateMeetingState(id: string, patch: { status?: MeetingStatus; startedAt?: Date; endedAt?: Date; lastError?: string | null }): Promise<void> {
  await tellMeeting(await prisma.botMeeting.update({ where: { id }, data: { ...patch, storedAt: null } }));
}

const AGAIN = { storedAt: null };

async function spoken(meetingId: string, texts: readonly string[]): Promise<string[]> {
  const masked = texts.map(maskPersonal);
  return masked.some((text, index) => text !== texts[index]) && (await masksPersonal({ meetings: { some: { id: meetingId } } })) ? masked : [...texts];
}

export async function appendUtterance(meetingId: string, input: { kind: UtteranceKind; speaker: string; text: string; externalId?: string | null; meta?: object | null; at?: Date }): Promise<'new' | 'changed' | 'same'> {
  const [text] = await spoken(meetingId, [input.text]);
  const data = { meetingId, kind: input.kind, speaker: input.speaker.slice(0, 200), text, externalId: input.externalId ?? null, meta: input.meta ?? Prisma.JsonNull, ...(input.at ? { at: input.at } : {}) };
  try {
    await prisma.$transaction([prisma.botUtterance.create({ data }), prisma.botMeeting.updateMany({ where: { id: meetingId, storedAt: { not: null } }, data: AGAIN })]);
    return 'new';
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002' || !input.externalId) throw error;
    const existing = await prisma.botUtterance.findUnique({ where: { meetingId_externalId: { meetingId, externalId: input.externalId } } });
    if (!existing || existing.text === text) return 'same';
    await prisma.$transaction([prisma.botUtterance.update({ where: { id: existing.id }, data: { text } }), prisma.botMeeting.updateMany({ where: { id: meetingId, storedAt: { not: null } }, data: AGAIN })]);
    return 'changed';
  }
}

export async function hasUtterance(meetingId: string, externalId: string): Promise<boolean> {
  return (await prisma.botUtterance.count({ where: { meetingId, externalId } })) > 0;
}

function movedLine(line: StoredMessage): BotUtterance {
  const { kind, ...meta } = line.meta ?? {};
  return { id: line.id, meetingId: line.conversationId, kind: typeof kind === 'string' ? kind : 'speech', speaker: line.author, text: line.text, externalId: line.externalId, meta: Object.keys(meta).length ? (meta as Prisma.JsonObject) : null, at: new Date(line.createdAt) };
}

/** The whole transcript, also when it has moved to the bot's own database. Throws StoreUnreachable when that one does not answer. */
export async function meetingUtterances(meetingId: string): Promise<BotUtterance[]> {
  const [here, talk] = await Promise.all([
    prisma.botUtterance.findMany({ where: { meetingId }, orderBy: [{ at: 'asc' }, { id: 'asc' }] }),
    prisma.botMeeting.findUnique({ where: { id: meetingId }, select: { id: true, botId: true, movedAt: true, movedTo: true } }),
  ]);
  if (!talk?.movedTo) return here;
  const known = new Set(here.map((row) => row.id));
  return [...(await wholeTalk(talk)).filter((line) => !known.has(line.id)).map(movedLine), ...here].sort((left, right) => left.at.getTime() - right.at.getTime() || (left.id < right.id ? -1 : 1));
}

export async function recentUtterances(meetingId: string, take = 120): Promise<BotUtterance[]> {
  const rows = await prisma.botUtterance.findMany({ where: { meetingId, kind: { not: 'event' } }, orderBy: [{ at: 'desc' }, { id: 'desc' }], take });
  return rows.reverse();
}

export async function replaceSpeech(meetingId: string, lines: readonly { speaker: string; text: string; offsetMs: number }[], startedAt: Date | null): Promise<number> {
  const origin = startedAt?.getTime() ?? Date.now();
  const texts = await spoken(meetingId, lines.map((line) => line.text));
  await prisma.$transaction([
    prisma.botUtterance.deleteMany({ where: { meetingId, kind: 'speech' } }),
    prisma.botUtterance.createMany({
      data: lines.map((line, index) => ({ meetingId, kind: 'speech', speaker: line.speaker.slice(0, 200), text: texts[index], externalId: `final:${index}`, meta: { offsetMs: line.offsetMs, final: true }, at: new Date(origin + Math.max(0, line.offsetMs)) })),
    }),
    prisma.botMeeting.update({ where: { id: meetingId }, data: AGAIN }),
  ]);
  return lines.length;
}

export async function bumpAnswers(meetingId: string): Promise<number> {
  const row = await prisma.botMeeting.update({ where: { id: meetingId }, data: { answers: { increment: 1 } }, select: { answers: true } });
  return row.answers;
}

export async function setReportState(meetingId: string, status: ReportStatus, error: string | null = null): Promise<void> {
  await tellMeeting(await prisma.botMeeting.update({ where: { id: meetingId }, data: { reportStatus: status, reportError: error, ...AGAIN } }));
}

export async function claimReport(meetingId: string, mode: 'first' | 'again', now = Date.now()): Promise<boolean> {
  const where = mode === 'first' ? { reportStatus: 'none' } : { OR: [{ reportStatus: { not: 'pending' } }, { updatedAt: { lt: new Date(now - REPORT_STALE_MS) } }] };
  const { count } = await prisma.botMeeting.updateMany({ where: { id: meetingId, ...where }, data: { reportStatus: 'pending', reportError: null } });
  return count > 0;
}

export async function saveReport(meetingId: string, report: StoredReport, items: MeetingReport['actionItems'], at = new Date()): Promise<void> {
  const previous = await prisma.botActionItem.findMany({ where: { meetingId, done: true }, select: { text: true } });
  const done = new Set(previous.map((item) => foldText(item.text)));
  await prisma.$transaction([
    prisma.botActionItem.deleteMany({ where: { meetingId } }),
    prisma.botActionItem.createMany({ data: items.map((item, position) => ({ meetingId, text: item.text, owner: item.owner, due: item.due, position, done: done.has(foldText(item.text)) })) }),
    prisma.botMeeting.update({ where: { id: meetingId }, data: { report, reportStatus: 'ready', reportError: null, reportAt: at, ...AGAIN } }),
  ]);
  await tellMeeting(await prisma.botMeeting.findUnique({ where: { id: meetingId }, select: { id: true, botId: true } }));
}

export async function setActionItemDone(botId: string, itemId: string, done: boolean): Promise<string | null> {
  const item = await prisma.botActionItem.findUnique({ where: { id: itemId }, include: { meeting: { select: { botId: true, id: true } } } });
  if (!item || item.meeting.botId !== botId) return null;
  await prisma.$transaction([prisma.botActionItem.update({ where: { id: itemId }, data: { done } }), prisma.botMeeting.update({ where: { id: item.meeting.id }, data: AGAIN })]);
  return item.meeting.id;
}

export interface MeetingListItem {
  id: string;
  title: string;
  status: string;
  mode: string;
  meetingUrl: string;
  createdAt: number;
  joinAt: number | null;
  startedAt: number | null;
  endedAt: number | null;
  answers: number;
  reportStatus: string;
  items: { open: number; total: number };
  project: string | null;
}

export async function listMeetings(botId: string, take = 100): Promise<MeetingListItem[]> {
  const rows = await prisma.botMeeting.findMany({ where: { botId }, orderBy: { createdAt: 'desc' }, take, include: { actionItems: { select: { done: true } } } });
  const projectIds = [...new Set(rows.map((row) => row.projectId).filter((id): id is string => Boolean(id)))];
  const projects = projectIds.length ? await prisma.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, name: true } }) : [];
  const names = new Map(projects.map((project) => [project.id, project.name]));
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    status: row.status,
    mode: row.mode,
    meetingUrl: row.meetingUrl,
    createdAt: row.createdAt.getTime(),
    joinAt: row.joinAt?.getTime() ?? null,
    startedAt: row.startedAt?.getTime() ?? null,
    endedAt: row.endedAt?.getTime() ?? null,
    answers: row.answers,
    reportStatus: row.reportStatus,
    items: { open: row.actionItems.filter((item) => !item.done).length, total: row.actionItems.length },
    project: row.projectId ? (names.get(row.projectId) ?? null) : null,
  }));
}

export async function meetingCounts(botId: string): Promise<{ total: number; live: number; openItems: number }> {
  const [total, live, openItems] = await Promise.all([
    prisma.botMeeting.count({ where: { botId } }),
    prisma.botMeeting.count({ where: { botId, status: { in: ['joining', 'waiting', 'in_call'] } } }),
    prisma.botActionItem.count({ where: { meeting: { botId }, done: false } }),
  ]);
  return { total, live, openItems };
}

export interface UtteranceView {
  id: string;
  kind: string;
  speaker: string;
  text: string;
  at: number;
  meta: Record<string, unknown> | null;
}

export interface ActionItemView {
  id: string;
  text: string;
  owner: string;
  due: string;
  done: boolean;
}

export interface MeetingDetail {
  id: string;
  title: string;
  status: string;
  mode: string;
  meetingUrl: string;
  backend: MeetBackend | null;
  channelId: string | null;
  project: { slug: string; name: string } | null;
  createdAt: number;
  joinAt: number | null;
  startedAt: number | null;
  endedAt: number | null;
  lastError: string | null;
  answers: number;
  createdBy: string | null;
  report: StoredReport | null;
  reportStatus: string;
  reportError: string | null;
  reportAt: number | null;
  reportStale: boolean;
  items: ActionItemView[];
  utterances: UtteranceView[];
  unread: Unread | null;
}

export async function meetingDetail(botId: string, id: string, now = Date.now()): Promise<MeetingDetail | null> {
  const row = await botMeeting(botId, id);
  if (!row) return null;
  let unread: Unread | null = null;
  const lines = meetingUtterances(id).catch((error: unknown) => {
    if (!(error instanceof StoreUnreachable)) throw error;
    unread = { store: error.store, reason: error.reason };
    return [];
  });
  const [items, utterances, project, creator] = await Promise.all([
    prisma.botActionItem.findMany({ where: { meetingId: id }, orderBy: { position: 'asc' } }),
    lines,
    row.projectId ? prisma.project.findUnique({ where: { id: row.projectId }, select: { slug: true, name: true } }) : Promise.resolve(null),
    row.createdById ? prisma.user.findUnique({ where: { id: row.createdById }, select: { name: true } }) : Promise.resolve(null),
  ]);
  const settings = row.channel ? channelSettings(row.channel, meetSettingsSchema) : null;
  const report = row.report ? storedReportSchema.safeParse(row.report) : null;
  return {
    id: row.id,
    title: row.title,
    status: row.status,
    mode: row.mode,
    meetingUrl: row.meetingUrl,
    backend: settings?.backend ?? null,
    channelId: row.channelId,
    project,
    createdAt: row.createdAt.getTime(),
    joinAt: row.joinAt?.getTime() ?? null,
    startedAt: row.startedAt?.getTime() ?? null,
    endedAt: row.endedAt?.getTime() ?? null,
    lastError: row.lastError,
    answers: row.answers,
    createdBy: creator?.name ?? null,
    report: report?.success ? report.data : null,
    reportStatus: row.reportStatus,
    reportError: row.reportError,
    reportAt: row.reportAt?.getTime() ?? null,
    reportStale: row.reportStatus === 'pending' && now - row.updatedAt.getTime() > REPORT_STALE_MS,
    items: items.map((item) => ({ id: item.id, text: item.text, owner: item.owner, due: item.due, done: item.done })),
    utterances: utterances.map((utterance) => ({
      id: utterance.id,
      kind: utterance.kind,
      speaker: utterance.speaker,
      text: utterance.text,
      at: utterance.at.getTime(),
      meta: utterance.meta && typeof utterance.meta === 'object' && !Array.isArray(utterance.meta) ? (utterance.meta as Record<string, unknown>) : null,
    })),
    unread,
  };
}

export async function meetingRows(botId: string, filter: { status?: MeetingStatus | null; cursor?: string | null; take: number }): Promise<{ rows: BotMeeting[]; open: Map<string, number>; next: string | null }> {
  const rows = await prisma.botMeeting.findMany({ where: { botId, ...(filter.status ? { status: filter.status } : {}) }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: filter.take + 1, ...(filter.cursor ? { cursor: { id: filter.cursor }, skip: 1 } : {}) });
  const page = rows.slice(0, filter.take);
  const counts = page.length ? await prisma.botActionItem.groupBy({ by: ['meetingId'], where: { meetingId: { in: page.map((row) => row.id) }, done: false }, _count: { _all: true } }) : [];
  return { rows: page, open: new Map(counts.map((item) => [item.meetingId, item._count._all])), next: rows.length > filter.take ? (page.at(-1)?.id ?? null) : null };
}

export async function meetingItems(meetingId: string): Promise<BotActionItem[]> {
  return prisma.botActionItem.findMany({ where: { meetingId }, orderBy: [{ position: 'asc' }, { id: 'asc' }] });
}
