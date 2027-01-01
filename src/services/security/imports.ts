import { randomBytes } from 'node:crypto';
import type { Prisma, SecurityScanRun } from '@prisma/client';
import { isGroup } from '@/core/resources/kinds';
import type { EvaluatedHit } from '@/core/rules/catalog';
import type { ImportSummary, ImportTarget, PlaceMapping } from '@/core/security/imports/plan';
import { LEFT_OUT, hostsInConfig, importIdentity, importRows, importSummary, lookedAgain } from '@/core/security/imports/plan';
import type { ImportTool, ImportedReport } from '@/core/security/imports/model';
import { IMPORT_FINDINGS, ImportRefused } from '@/core/security/imports/model';
import { readImport } from '@/core/security/imports/read';
import type { ScanReportSettings } from '@/core/security/report-settings';
import { IMPORT_RULE } from '@/core/security/results';
import { memberKindOf, readScope } from '@/core/security/scans';
import { prisma } from '@/services/db/client';
import { reconcileScope } from '@/services/insights/findings';
import type { ResourceRecord } from '@/services/resources/repo';
import { listResources } from '@/services/resources/repo';
import { acceptedInSettings, isAcceptedRisk, scanFinished } from './engine';

const NAME_FIELDS = new Set(['name', 'container', 'composeService', 'instance', 'image', 'workload', 'service']);
const REMEMBERED = 30;

function namesInConfig(value: unknown, field = ''): string[] {
  if (Array.isArray(value)) return value.flatMap((item) => namesInConfig(item, field));
  if (value && typeof value === 'object') return Object.entries(value as Record<string, unknown>).flatMap(([key, item]) => namesInConfig(item, key));
  return typeof value === 'string' && NAME_FIELDS.has(field) && value.trim().length > 1 ? [value.trim()] : [];
}

async function importTargets(projectId: string): Promise<{ targets: ImportTarget[]; resources: ResourceRecord[] }> {
  const [all, links] = await Promise.all([listResources(projectId), prisma.repoLink.findMany({ where: { projectId }, select: { resourceId: true, repository: { select: { name: true } } } })]);
  const resources = all.filter((resource) => !isGroup(resource.kind));
  return {
    resources,
    targets: resources.map((resource) => ({
      id: resource.id,
      name: resource.name,
      kind: memberKindOf(resource.kind, resource.config),
      hosts: hostsInConfig(resource.config),
      names: [resource.name, ...namesInConfig(resource.config), ...links.filter((link) => link.resourceId === resource.id).map((link) => link.repository.name)],
    })),
  };
}

interface ReadFile {
  whole: ImportedReport;
  report: ImportedReport;
  cut: number;
}

function readFile(source: string, fileName: string): ReadFile {
  const whole = readImport(source, fileName);
  if (!whole.findings.length && !whole.places.length) throw new ImportRefused('security.import.error.empty');
  const cut = Math.max(0, whole.findings.length - IMPORT_FINDINGS);
  return { whole, report: cut ? { ...whole, findings: whole.findings.slice(0, IMPORT_FINDINGS) } : whole, cut };
}

export interface ImportSource {
  tool: ImportTool;
  name: string;
  version: string;
  file: string;
  at: number | null;
}

interface StoredSource extends ImportSource {
  mapping?: Record<string, string | null>;
}

interface Standing {
  resourceId: string | null;
  resourceName: string;
  resourceKind: string;
  check: string;
  area: string;
  subject: string;
  state: string;
  severity: string | null;
  params: Prisma.JsonValue;
  evidence: Prisma.JsonValue;
}

/** What earlier files of the same tool left open: the newest result of each problem, if it still fails. */
async function standing(projectId: string, identity: string): Promise<Standing[]> {
  const rows = await prisma.$queryRaw<Standing[]>`
    SELECT DISTINCT ON (r."resourceId", r."check", r."subject") r."resourceId", r."resourceName", r."resourceKind", r."check", r."area", r."subject", r."state", r."severity", r."params", r."evidence"
    FROM "SecurityScanResult" r
    WHERE r."projectId" = ${projectId} AND starts_with(r."check", ${`${identity}.`})
    ORDER BY r."resourceId", r."check", r."subject", r."at" DESC`;
  return rows.filter((row) => row.state === 'fail');
}

const keyOf = (row: { resourceId: string | null; check: string; subject: string }) => `${row.resourceId ?? ''}|${row.check}|${row.subject}`;

/** Earlier problems the file no longer has, although it looked at the same places again. */
function answeredBy(whole: ImportedReport, targets: readonly ImportTarget[], mapping: PlaceMapping, earlier: readonly Standing[]): Standing[] {
  const seen = new Set(importRows(whole, targets, { mapping, notes: true }).map(keyOf));
  const again = lookedAgain({ places: whole.places.filter((place) => mapping[place.key] !== LEFT_OUT) });
  return earlier.filter((row) => !seen.has(keyOf(row)) && again(evidenceOf(row)));
}

const evidenceOf = (row: Standing): Record<string, unknown> => (row.evidence && typeof row.evidence === 'object' && !Array.isArray(row.evidence) ? (row.evidence as Record<string, unknown>) : {});

/** Where the same tool's places went the last time somebody chose for them. */
async function rememberedPlaces(projectId: string, report: ImportedReport, known: ReadonlySet<string>): Promise<Record<string, string | null>> {
  const runs = await prisma.securityScanRun.findMany({ where: { projectId, trigger: 'import' }, orderBy: { startedAt: 'desc' }, take: REMEMBERED, select: { source: true } });
  const keys = new Set(importSummary(report, []).places.map((place) => place.key));
  const out: Record<string, string | null> = {};
  for (const { source } of runs) {
    const stored = source as StoredSource | null;
    if (!stored?.mapping || importIdentity({ tool: stored.tool, name: stored.name }) !== importIdentity(report)) continue;
    for (const [key, id] of Object.entries(stored.mapping)) if (keys.has(key) && !Object.hasOwn(out, key) && (id === null || id === LEFT_OUT || known.has(id))) out[key] = id;
  }
  return out;
}

export interface ImportPreview {
  summary: ImportSummary;
  mapping: Record<string, string | null>;
  results: number;
  missing: number;
  cut: number;
}

/** What a file holds and where its findings would go, before anything is kept. */
export async function previewImport(projectId: string, source: string, fileName: string): Promise<ImportPreview> {
  const { whole, report, cut } = readFile(source, fileName);
  const { targets } = await importTargets(projectId);
  const mapping = await rememberedPlaces(projectId, report, new Set(targets.map((target) => target.id)));
  const missing = answeredBy(whole, targets, mapping, await standing(projectId, importIdentity(report))).length;
  return { summary: importSummary(report, targets), mapping, results: importRows(report, targets, { mapping, notes: false }).length, missing, cut };
}

export interface ImportRequest {
  source: string;
  fileName: string;
  mapping: PlaceMapping;
  notes: boolean;
  settle: boolean;
  report?: ScanReportSettings;
  userId: string | null;
}

interface Open {
  check: string;
  subject: string;
  severity: string | null;
  params: unknown;
  evidence: unknown;
}

const importedScope = (resourceId: string | null, identity: string) => `scan:${resourceId ?? 'project'}:${identity}`;

async function reconcile(project: { id: string; slug: string }, identity: string, place: { resourceId: string | null; resourceName: string }, open: readonly Open[]) {
  const accepted = await acceptedInSettings(project.id);
  const hits = open
    .filter((row) => (row.severity === 'CRIT' || row.severity === 'WARN') && !isAcceptedRisk(accepted, place.resourceId, row.check, row.severity))
    .map((row) => ({ ruleKey: IMPORT_RULE, subject: row.subject ? `${row.check}|${row.subject}` : row.check, severity: row.severity, params: row.params, evidence: row.evidence }) as EvaluatedHit);
  return reconcileScope({ projectId: project.id, projectSlug: project.slug, source: 'security', scopeKey: importedScope(place.resourceId, identity), ...place, hits, settled: true, quiet: true });
}

/** Takes the findings of another tool over as a scan of their own. */
export async function importResults(projectId: string, input: ImportRequest): Promise<{ run: SecurityScanRun; cut: number }> {
  const { whole, report, cut } = readFile(input.source, input.fileName);
  const { targets, resources } = await importTargets(projectId);
  const known = new Map(resources.map((resource) => [resource.id, resource]));
  const mapping = Object.fromEntries(Object.entries(input.mapping).filter(([, id]) => id === null || id === LEFT_OUT || known.has(id)));
  const rows = importRows(report, targets, { mapping, notes: input.notes });
  const identity = importIdentity(report);
  const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { id: true, slug: true, name: true } });
  const seen = new Set(rows.map(keyOf));
  const earlier = (await standing(projectId, identity)).filter((row) => !seen.has(keyOf(row)));
  const gone = input.settle ? answeredBy(whole, targets, mapping, earlier) : [];
  const kept = earlier.filter((row) => !gone.includes(row));
  const count = (severity: string) => rows.filter((row) => row.severity === severity).length;
  const source: StoredSource = { tool: report.tool, name: report.name, version: report.version, file: input.fileName.slice(0, 200), at: report.at, mapping };
  const now = new Date();
  const run = await prisma.securityScanRun.create({
    data: {
      projectId,
      name: `${report.name || 'CSV'} · ${input.fileName}`.slice(0, 120),
      trigger: 'import',
      status: 'RUNNING',
      scope: readScope({}) as unknown as Prisma.InputJsonValue,
      report: (input.report ?? {}) as unknown as Prisma.InputJsonValue,
      source: source as unknown as Prisma.InputJsonValue,
      marker: randomBytes(9).toString('hex'),
      userId: input.userId,
      startedAt: now,
    },
  });
  const placed = (id: string | null): { resourceId: string | null; resourceName: string; resourceKind: string } => {
    const resource = id ? known.get(id) : null;
    return resource ? { resourceId: resource.id, resourceName: resource.name, resourceKind: resource.kind } : { resourceId: null, resourceName: project.name, resourceKind: 'project' };
  };
  await prisma.securityScanResult.createMany({
    data: [
      ...rows.map((row) => ({ runId: run.id, projectId, ...placed(row.resourceId), check: row.check, area: row.area, subject: row.subject, state: 'fail', severity: row.severity as string | null, params: row.params as Prisma.InputJsonValue, evidence: row.evidence as Prisma.InputJsonValue, reason: null, at: now })),
      ...gone.map((row) => ({ runId: run.id, projectId, resourceId: row.resourceId, resourceName: row.resourceName, resourceKind: row.resourceKind, check: row.check, area: row.area, subject: row.subject, state: 'pass', severity: null, params: row.params as Prisma.InputJsonValue, evidence: {}, reason: null, at: now })),
    ],
  });
  let opened = 0;
  let resolved = 0;
  const touched = new Set([...rows, ...gone].map((row) => row.resourceId));
  for (const id of touched) {
    const { resourceId, resourceName } = placed(id);
    const changed = await reconcile(project, identity, { resourceId, resourceName }, [...rows, ...kept].filter((row) => row.resourceId === id));
    opened += changed.opened.length;
    resolved += changed.resolved.length;
  }
  const places = new Set(importSummary(report, targets).places.flatMap((place) => (Object.hasOwn(mapping, place.key) ? [mapping[place.key]] : place.goesTo)).filter((id) => id !== null && id !== LEFT_OUT));
  const finished = await prisma.securityScanRun.update({
    where: { id: run.id },
    data: { status: 'SUCCEEDED', finishedAt: new Date(), resources: places.size, scanned: places.size, passed: gone.length, failed: rows.length, crit: count('CRIT'), warn: count('WARN'), info: count('INFO'), opened, resolved },
  });
  await scanFinished({ run: finished, notify: null, opened: [], resolved: [], escalated: [] });
  return { run: finished, cut };
}

/** Takes an import back: its results go, and what an earlier file of the same tool said counts again. */
export async function deleteImport(projectId: string, runId: string): Promise<{ name: string } | null> {
  const run = await prisma.securityScanRun.findFirst({ where: { id: runId, projectId, trigger: 'import' } });
  if (!run) return null;
  const rows = await prisma.securityScanResult.findMany({ where: { runId }, select: { resourceId: true, resourceName: true } });
  const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { id: true, slug: true } });
  await prisma.securityScanRun.delete({ where: { id: runId } });
  const source = run.source as StoredSource | null;
  const identity = importIdentity({ tool: source?.tool ?? 'table', name: source?.name ?? '' });
  const left = await standing(projectId, identity);
  for (const place of new Map(rows.map((row) => [row.resourceId, row])).values()) await reconcile(project, identity, place, left.filter((row) => row.resourceId === place.resourceId));
  return { name: run.name };
}
