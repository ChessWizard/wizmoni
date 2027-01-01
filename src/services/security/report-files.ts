import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Prisma, SecurityBlock, SecurityScanRun } from '@prisma/client';
import { isDocumentFormat } from '@/core/documents/model';
import { documentName } from '@/core/files/exports';
import { csvOf } from '@/core/format/csv';
import { describeError } from '@/core/format/errors';
import { formatDuration } from '@/core/format/units';
import { REPORT_LINK_DAYS, isoWallTime } from '@/core/reports/model';
import { blockStanding } from '@/core/security/block-places';
import type { BlockStatus } from '@/core/security/blocks';
import { OPEN_STATUSES, readTarget } from '@/core/security/blocks';
import { reportDocument, reportTitle } from '@/core/security/report/document';
import { reportJson } from '@/core/security/report/json';
import type { ReportAttack, ReportBlock, ReportData, ReportRisk, ReportRun, ReportSubject, ReportWords } from '@/core/security/report/model';
import { reportSarif } from '@/core/security/report/sarif';
import type { TableValue } from '@/core/security/report/tables';
import { reportSheets, reportTable } from '@/core/security/report/tables';
import type { ReportFormat, ScanReportSettings } from '@/core/security/report-settings';
import { REPORT_MEDIA, isReportFormat, scanReportSchema, storedReportHref } from '@/core/security/report-settings';
import { resultTitle } from '@/core/security/results';
import type { ScanResultRow } from '@/core/security/scans';
import { readReportSettings } from '@/core/security/scans';
import { serverSecret } from '@/services/auth/secret';
import { prisma } from '@/services/db/client';
import type { Look } from '@/services/documents/render';
import { documentLook, momentIn, renderParts } from '@/services/documents/render';
import type { Cell, Sheet } from '@/services/documents/workbook';
import { CELL_STYLE, sheetTitle, workbookFile } from '@/services/documents/workbook';
import { reachableTargets } from '@/services/hosts/access';
import { publicUrl } from '@/services/paths';
import { getResource } from '@/services/resources/repo';
import { NUMBER_LOCALE, isLocale } from '@/shared/i18n/config';
import { translateDynamic } from '@/shared/i18n/translate';
import { version } from '../../../package.json';
import type { AttackRow } from './attacks';
import { attackDetail, attacksBetween } from './attacks';
import type { PlaceRow } from './block-places';
import { blockPlaces } from './block-places';
import type { ScanReport } from './engine';
import { onScanFinished } from './engine';
import { guideSubjects } from './guides';
import { securitySettings } from './scan';
import { latestResults, scanRunDetail } from './scans';

const DAY_MS = 86_400_000;
const POSTURE_ATTACK_DAYS = 7;
const MOST_ATTACK_DAYS = 31;
const MOST_BYTES = 25 * 1024 * 1024;

export interface MadeReport {
  title: string;
  name: string;
  body: Buffer;
  mediaType: string;
}

export interface ReportRequest {
  subject: ReportSubject;
  id: string;
  project: { id: string; slug: string; name: string };
  withAttacks?: boolean;
}

function wordsFor(look: Look): ReportWords {
  const tag = NUMBER_LOCALE[look.locale];
  const [number, percent] = [new Intl.NumberFormat(tag, { maximumFractionDigits: 2 }), new Intl.NumberFormat(tag, { style: 'percent', maximumFractionDigits: 0 })];
  return {
    language: look.locale,
    say: (key, params) => translateDynamic(look.locale, key, params),
    number: (value) => number.format(value),
    percent: (share) => percent.format(share),
    moment: (at) => momentIn(look, at),
    duration: (ms) => formatDuration(ms / 1000, tag),
  };
}

function reportAttack(row: AttackRow): ReportAttack {
  const { id, type, stage, severity, status, startedAt, lastSeenAt, endedAt, requests, peakPerMinute, addresses, sources, routes, answers, partial, resourceId, resourceName } = row;
  return { id, type, stage, severity, status, startedAt, lastSeenAt, endedAt, requests, peakPerMinute, addresses, sources, routes, answers, partial, resourceId, resourceName };
}

function cloudPlace(place: { account: string; network: string; policy: string }): string {
  return [place.account, place.policy || place.network].filter(Boolean).join(' / ');
}

function reportBlock(row: SecurityBlock, places: ReadonlyMap<string, PlaceRow>): ReportBlock {
  const [old, held] = [readTarget(row.target), row.placeId ? places.get(row.placeId) : undefined];
  const place = (held && (held.name || held.resourceName || cloudPlace(held))) || cloudPlace(old);
  return { address: row.address, method: row.method, place, status: row.status, standing: blockStanding(row.status as BlockStatus, held?.health), reason: row.reason, by: row.createdBy, createdAt: row.createdAt.getTime(), expiresAt: row.expiresAt?.getTime() ?? null, error: row.error };
}

async function reportBlocks(projectId: string, where: Prisma.SecurityBlockWhereInput): Promise<ReportBlock[]> {
  const [places, rows] = await Promise.all([blockPlaces(projectId), prisma.securityBlock.findMany({ where: { projectId, ...where }, orderBy: { createdAt: 'desc' }, take: 500 })]);
  const known = new Map(places.map((place) => [place.id, place]));
  return rows.map((row) => reportBlock(row, known));
}

function blocksSince(projectId: string, from: number, attacks: readonly AttackRow[] | null): Promise<ReportBlock[]> {
  return reportBlocks(projectId, attacks ? { attackId: { in: attacks.map((attack) => attack.id) } } : { OR: [{ status: { in: [...OPEN_STATUSES] } }, { createdAt: { gte: new Date(from) } }] });
}

async function risksIn(projectId: string, results: readonly ScanResultRow[], words: ReportWords): Promise<ReportRisk[]> {
  const accepted = results.filter((row) => row.accepted);
  if (!accepted.length) return [];
  const known = (await securitySettings(projectId)).accepted;
  return accepted.map((row) => {
    const risk = known.find((item) => item.resourceId === row.resourceId && item.check === row.check);
    return { check: row.check, rule: row.rule, title: resultTitle(row, words.say), resourceName: row.resourceId === null ? words.say('security.result.project') : row.resourceName, severity: row.severity ?? 'INFO', note: risk?.note ?? '', by: risk?.by ?? '', at: risk?.at ?? row.at, until: risk?.until ?? null };
  });
}

async function scanBefore(run: { projectId: string; profileId: string | null; startedAt: number }): Promise<number | null> {
  const before = await prisma.securityScanRun.findFirst({ where: { projectId: run.projectId, profileId: run.profileId, trigger: { not: 'import' }, startedAt: { lt: new Date(run.startedAt) } }, orderBy: { startedAt: 'desc' }, select: { startedAt: true } });
  return before?.startedAt.getTime() ?? null;
}

type Part = Omit<ReportData, 'project' | 'at' | 'timeZone' | 'subjects' | 'risks' | 'subject'>;

async function scanPart(request: ReportRequest, settings: ScanReportSettings | null): Promise<Part | null> {
  const { project, id } = request;
  const detail = await scanRunDetail(project.id, id);
  if (!detail) return null;
  const { run, results } = detail;
  const wanted = settings ?? scanReportSchema.parse({});
  const attacked = wanted.attacks && !run.source && request.withAttacks !== false;
  const until = run.finishedAt ?? Date.now();
  const lookedBack = run.startedAt - run.scope.lookbackHours * 3_600_000;
  const from = attacked ? Math.max((await scanBefore({ projectId: project.id, profileId: run.profileId, startedAt: run.startedAt })) ?? lookedBack, until - MOST_ATTACK_DAYS * DAY_MS) : null;
  const attacks = from === null ? null : await attacksBetween(project.id, { from, until }, run.scope.resourceIds.length ? [...new Set(results.flatMap((row) => row.resourceId ?? []))] : null);
  const told: ReportRun = {
    id: run.id,
    trigger: run.trigger,
    status: run.status,
    depth: run.scope.depth,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    resources: run.scanned || run.resources,
    checks: results.length,
    opened: run.opened,
    resolved: run.resolved,
    by: run.by,
    source: run.source ? { name: run.source.name, version: run.source.version, file: run.source.file } : null,
    error: run.error,
  };
  return { name: run.name, link: publicUrl(`/p/${project.slug}/security/scans/${run.id}`) ?? '', run: told, contents: wanted.contents, results, attacks: attacks?.map(reportAttack) ?? null, attacksSince: from, blocks: from === null ? [] : await blocksSince(project.id, from, null) };
}

async function standingPart(request: ReportRequest, now: number): Promise<Part | null> {
  const { project, id, subject } = request;
  const resource = subject === 'resource' ? await getResource(id) : null;
  if (subject === 'resource' && resource?.projectId !== project.id) return null;
  const scope = resource ? [...new Set([resource.id, ...(await reachableTargets(resource)).map((target) => target.id)])] : null;
  const from = now - POSTURE_ATTACK_DAYS * DAY_MS;
  const [results, attacks] = await Promise.all([latestResults(project.id, scope, now), request.withAttacks === false ? null : attacksBetween(project.id, { from, until: now }, scope)]);
  return {
    name: resource?.name ?? project.name,
    link: publicUrl(resource ? `/p/${project.slug}/resources/${resource.id}/security` : `/p/${project.slug}/security`) ?? '',
    run: null,
    contents: 'all',
    results,
    attacks: attacks?.map(reportAttack) ?? null,
    attacksSince: attacks && from,
    blocks: attacks ? await blocksSince(project.id, from, resource ? attacks : null) : [],
  };
}

async function attackPart(request: ReportRequest): Promise<Part | null> {
  const { project, id } = request;
  const detail = await attackDetail(project.id, project.slug, id);
  if (!detail) return null;
  return { name: detail.attack.resourceName, link: publicUrl(`/p/${project.slug}/security/attacks/${id}`) ?? '', run: null, contents: 'all', results: [], attacks: [reportAttack(detail.attack)], attacksSince: null, blocks: await reportBlocks(project.id, { id: { in: detail.blocks.map((block) => block.id) } }) };
}

/** Everything a report says, read from what the scans and the watch have stored; null when there is nothing by that id in the project. */
export async function reportDataFor(request: ReportRequest, look: Look, settings: ScanReportSettings | null = null): Promise<ReportData | null> {
  const part = request.subject === 'scan' ? await scanPart(request, settings) : request.subject === 'attack' ? await attackPart(request) : await standingPart(request, look.at);
  if (!part) return null;
  const words = wordsFor(look);
  const [subjects, risks] = await Promise.all([guideSubjects(request.project.id), risksIn(request.project.id, part.results, words)]);
  return { ...part, subject: request.subject, project: request.project.name, at: look.at, timeZone: look.timeZone ?? null, subjects, risks };
}

const isTime = (value: TableValue): value is { time: number } => typeof value === 'object' && value !== null;

function sheetOf(sheet: { name: string; head: string[]; rows: TableValue[][] }, taken: Set<string>): Sheet {
  const cell = (value: TableValue): Cell => (isTime(value) ? { value: value.time, time: true, style: CELL_STYLE.minute } : { value, style: typeof value === 'number' ? CELL_STYLE.whole : CELL_STYLE.wrap });
  return { name: sheetTitle(sheet.name, taken), rows: [sheet.head.map((value) => ({ value, style: CELL_STYLE.header })), ...sheet.rows.map((row) => row.map(cell))], headerRow: 1, filter: sheet.rows.length > 1 };
}

const pretty = (value: unknown) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8');

function bodyOf(data: ReportData, format: ReportFormat, look: Look): Buffer {
  const words = wordsFor(look);
  const zone = look.timeZone ?? 'UTC';
  if (isDocumentFormat(format)) return renderParts(reportDocument(data, words), format, look).body;
  if (format === 'json') return pretty(reportJson(data, words));
  if (format === 'sarif') return pretty(reportSarif(data, words, version));
  if (format === 'csv') {
    const table = reportTable(data, words);
    return Buffer.from(csvOf([table.head, ...table.rows.map((row) => row.map((value) => (isTime(value) ? isoWallTime(value.time, zone) : String(value ?? ''))))]), 'utf8');
  }
  const taken = new Set<string>();
  return workbookFile({ title: reportTitle(data, words), author: look.brand, at: look.at, timeZone: zone, language: look.locale, sheets: reportSheets(data, words).map((sheet) => sheetOf(sheet, taken)) });
}

/** One security report in one format, as a file the person can keep. */
export function makeReport(data: ReportData, format: ReportFormat, look: Look): MadeReport {
  const title = reportTitle(data, wordsFor(look));
  const day = isoWallTime(data.run?.startedAt ?? data.at, look.timeZone ?? 'UTC').slice(0, 10);
  return { title, name: documentName(`${title} ${day}`, format), body: bodyOf(data, format, look), mediaType: REPORT_MEDIA[format] };
}

async function zoneOf(run: Pick<SecurityScanRun, 'profileId'>): Promise<string> {
  const profile = run.profileId ? await prisma.securityScanProfile.findUnique({ where: { id: run.profileId }, select: { timeZone: true } }) : null;
  return profile?.timeZone ?? 'UTC';
}

/** Makes the files the scan was asked to leave behind and keeps them with it. */
export async function storeReports({ run }: Pick<ScanReport, 'run'>): Promise<void> {
  const settings = readReportSettings(run.report);
  if (!settings.formats.length || (run.status !== 'SUCCEEDED' && run.status !== 'PARTIAL')) return;
  try {
    const project = await prisma.project.findUnique({ where: { id: run.projectId }, select: { id: true, slug: true, name: true } });
    if (!project) return;
    const look = await documentLook(isLocale(settings.language) ? settings.language : 'en', await zoneOf(run), run.finishedAt?.getTime());
    const data = await reportDataFor({ subject: 'scan', id: run.id, project }, look, settings);
    if (!data) return;
    for (const format of settings.formats) {
      const { name, mediaType, body } = makeReport(data, format, look);
      if (body.length > MOST_BYTES) throw new Error('security.report.error.size');
      const file = { name, mediaType, size: body.length, sha256: createHash('sha256').update(body).digest('hex'), bytes: new Uint8Array(body) };
      await prisma.securityScanReport.upsert({ where: { runId_format_locale: { runId: run.id, format, locale: look.locale } }, create: { runId: run.id, projectId: run.projectId, format, locale: look.locale, ...file }, update: file });
    }
    await prisma.securityScanRun.updateMany({ where: { id: run.id }, data: { reportError: null } });
  } catch (error) {
    await prisma.securityScanRun.updateMany({ where: { id: run.id }, data: { reportError: describeError(error).slice(0, 500) } });
  }
}

export interface StoredFile {
  name: string;
  mediaType: string;
  body: Uint8Array;
}

export async function storedReport(runId: string, format: ReportFormat, locale?: string | null): Promise<StoredFile | null> {
  const row = await prisma.securityScanReport.findFirst({ where: { runId, format, ...(locale ? { locale } : {}) }, orderBy: { createdAt: 'desc' }, select: { name: true, mediaType: true, bytes: true } });
  return row ? { name: row.name, mediaType: row.mediaType, body: row.bytes } : null;
}

function signature(runId: string, format: ReportFormat, expires: number): string {
  return createHmac('sha256', serverSecret()).update(`security-report:${runId}:${format}:${expires}`).digest('base64url');
}

export function securityReportPath(runId: string, format: ReportFormat, expires: number): string {
  return `${storedReportHref(runId, format)}?key=${expires}.${signature(runId, format, expires)}`;
}

export function reportKeyValid(runId: string, format: ReportFormat, key: string, now = Date.now()): boolean {
  const [until, given] = key.split('.');
  const expires = Number(until);
  if (!given || !Number.isSafeInteger(expires) || expires < now) return false;
  const [expected, actual] = [Buffer.from(signature(runId, format, expires)), Buffer.from(given)];
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/** Links to the stored files of a scan, for a message whose readers may not be signed in; none when they are turned off or there is no public address. */
export async function reportLinks(run: Pick<SecurityScanRun, 'id' | 'report'>, now = Date.now()): Promise<{ format: ReportFormat; url: string }[]> {
  if (!readReportSettings(run.report).links) return [];
  const stored = await prisma.securityScanReport.findMany({ where: { runId: run.id }, select: { format: true }, orderBy: { createdAt: 'asc' } });
  return stored.flatMap(({ format }) => {
    const url = isReportFormat(format) ? publicUrl(securityReportPath(run.id, format, now + REPORT_LINK_DAYS * DAY_MS)) : undefined;
    return url ? [{ format: format as ReportFormat, url }] : [];
  });
}

onScanFinished(storeReports, 'reports');
