import { coded } from '../../format/coded';
import type { MemberKind } from '../../resources/kinds';
import type { Severity } from '../../rules/types';
import { severityRank } from '../../rules/types';
import type { OwaspRisk, ScanArea } from '../checks';
import type { ResultParams } from '../results';
import { IMPORT_RULE } from '../results';
import { compareVersions } from '../versions';
import { areaOfRisk, owaspOfWeakness } from '../weaknesses';
import type { ImportTool, ImportedFinding, ImportedReport, Rating } from './model';
import { LEFT_OUT, RATINGS, importedSeverity, placeKey } from './model';

export interface ImportTarget {
  id: string;
  name: string;
  kind: MemberKind;
  hosts: { host: string; port: number | null }[];
  names: string[];
}

export { LEFT_OUT };
export type PlaceMapping = Readonly<Record<string, string | null>>;

export interface ImportPlace {
  key: string;
  label: string;
  findings: number;
  worst: Rating | null;
  goesTo: (string | null)[];
}

export interface ImportSummary {
  tool: ImportTool;
  name: string;
  version: string;
  at: number | null;
  ratings: Record<Rating, number>;
  places: ImportPlace[];
}

export interface ImportRow {
  resourceId: string | null;
  check: string;
  subject: string;
  area: ScanArea;
  severity: Severity;
  params: ResultParams;
  evidence: Record<string, unknown>;
}

const APPS_FIRST: readonly MemberKind[] = ['webapp', 'api', 'zitadel', 'proxy', 'endpoint'];
const DOORS_FIRST: readonly MemberKind[] = ['proxy', 'webapp', 'api', 'zitadel', 'endpoint'];
const DOOR_TOOLS: ReadonlySet<ImportTool> = new Set(['testssl', 'nmap', 'nessus', 'openvas']);
const MACHINE_TOOLS: ReadonlySet<ImportTool> = new Set(['nmap', 'nessus', 'openvas']);
const HOST_FIELDS = new Set(['address', 'host', 'hostname', 'ip']);
const URL_LIKE = /^[a-z][a-z0-9+.-]*:\/\//i;
const HOST_PORT = /^(\[[^\]]+\]|[a-z0-9_.-]+):(\d{1,5})$/i;

const bare = (host: string) => host.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();

/** Every address a resource names in its settings, so that a finding about a host finds its resource. */
export function hostsInConfig(value: unknown, field = ''): { host: string; port: number | null }[] {
  if (Array.isArray(value)) return value.flatMap((item) => hostsInConfig(item, field));
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    const port = Number((value as { port?: unknown }).port);
    return entries.flatMap(([key, item]) => hostsInConfig(item, key).map((found) => (HOST_FIELDS.has(key) && found.port === null && port > 0 ? { ...found, port } : found)));
  }
  if (typeof value !== 'string') return [];
  return value.split(',').flatMap((part) => {
    const text = part.trim();
    if (URL_LIKE.test(text)) {
      if (!URL.canParse(text)) return [];
      const url = new URL(text);
      return url.hostname ? [{ host: bare(url.hostname), port: url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : url.protocol === 'http:' ? 80 : null }] : [];
    }
    const match = HOST_PORT.exec(text);
    if (match) return [{ host: bare(match[1]), port: Number(match[2]) }];
    return HOST_FIELDS.has(field) && /^[a-z0-9_.:-]+$/i.test(text) ? [{ host: bare(text), port: null }] : [];
  });
}

const simple = (value: string) => value.toLowerCase().replace(/@sha256:.*$/, '').replace(/:[\w.-]+$/, '').split('/').pop()?.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') ?? '';

const labelOf = (key: string) => key.replace(/^(host|artifact):/, '');

type Placer = (key: string, port: number | null) => string | null;

/** Finds the resource a finding is about: the one at the same port first, then the only site on that host; null is the project itself. */
export function placer(report: Pick<ImportedReport, 'tool' | 'places'>, targets: readonly ImportTarget[]): Placer {
  const also = new Map(report.places.map((place) => [place.key, place.also]));
  const order = DOOR_TOOLS.has(report.tool) ? DOORS_FIRST : APPS_FIRST;
  const rank = (target: ImportTarget) => (order.includes(target.kind) ? order.indexOf(target.kind) : target.kind === 'machine' ? order.length : -1);
  const best = (found: readonly ImportTarget[]) => [...found].sort((a, b) => rank(a) - rank(b))[0]?.id ?? null;
  const known = new Map<string, string | null>();
  const find: Placer = (key, port) => {
    if (key.startsWith('artifact:')) {
      const name = simple(key.slice(9));
      return name.length < 2 ? null : (targets.find((target) => target.names.some((item) => simple(item) === name))?.id ?? null);
    }
    if (!key.startsWith('host:')) return null;
    const names = new Set([key.slice(5), ...(also.get(key) ?? [])]);
    const here = targets.filter((target) => target.hosts.some((item) => names.has(item.host)));
    const exact = port === null ? [] : here.filter((target) => target.hosts.some((item) => names.has(item.host) && item.port === port));
    if (exact.length) return best(exact);
    if (MACHINE_TOOLS.has(report.tool)) return here.length === 1 ? here[0].id : null;
    return best(here.filter((target) => order.includes(target.kind)));
  };
  return (key, port) => {
    const id = `${port ?? ''}|${key}`;
    if (!known.has(id)) known.set(id, find(key, port));
    return known.get(id) ?? null;
  };
}

export function importSummary(report: ImportedReport, targets: readonly ImportTarget[]): ImportSummary {
  const ratings = Object.fromEntries(RATINGS.map((rating) => [rating, 0])) as Record<Rating, number>;
  const automatic = placer(report, targets);
  const places = new Map<string, ImportPlace>(report.places.map((place) => [place.key, { key: place.key, label: labelOf(place.key), findings: 0, worst: null, goesTo: [] }]));
  for (const item of report.findings) {
    const key = placeKey(item);
    const place = places.get(key) ?? { key, label: labelOf(key), findings: 0, worst: null, goesTo: [] };
    const target = automatic(key, item.port);
    ratings[item.rating] += 1;
    place.findings += 1;
    if (place.worst === null || RATINGS.indexOf(item.rating) < RATINGS.indexOf(place.worst)) place.worst = item.rating;
    if (!place.goesTo.includes(target)) place.goesTo.push(target);
    places.set(key, place);
  }
  for (const place of report.places) {
    const shown = places.get(place.key);
    if (shown && !shown.goesTo.length) shown.goesTo.push(automatic(place.key, MACHINE_TOOLS.has(report.tool) ? null : (place.ports?.[0] ?? null)));
  }
  return { tool: report.tool, name: report.name, version: report.version, at: report.at, ratings, places: [...places.values()].sort((a, b) => b.findings - a.findings || a.label.localeCompare(b.label)) };
}

const ORIGINS_MOST = 300;
const EVERYWHERE = '*';

const artifactName = (value: string) => value.replace(/@sha256:[0-9a-f]+$/i, '').replace(/:[\w.-]+$/, '');

const originOf = (item: ImportedFinding) => (item.host ? `host:${item.host}|${item.port ?? ''}` : item.artifact ? `artifact:${artifactName(item.artifact)}` : '');

/** Whether a file looked at everything an earlier result was seen at; only then does its silence mean that the problem is gone. */
export function lookedAgain(report: Pick<ImportedReport, 'places'>): (evidence: Record<string, unknown>) => boolean {
  const hosts = new Map<string, readonly number[] | null>();
  const artifacts = new Set<string>();
  let nameless = false;
  for (const place of report.places) {
    if (place.key.startsWith('host:')) {
      for (const name of [place.key.slice(5), ...place.also]) {
        const known = hosts.get(name);
        hosts.set(name, known === undefined ? place.ports : known && place.ports ? [...known, ...place.ports] : null);
      }
    } else if (place.key) artifacts.add(artifactName(place.key.slice(9)));
    else nameless = true;
  }
  const covers = (origin: unknown) => {
    if (typeof origin !== 'string' || origin === EVERYWHERE) return false;
    if (!origin) return nameless;
    if (origin.startsWith('artifact:')) return artifacts.has(origin.slice(9));
    const cut = origin.lastIndexOf('|');
    const ports = hosts.get(origin.slice(5, cut));
    const port = origin.slice(cut + 1);
    return ports !== undefined && (ports === null || !port || ports.includes(Number(port)));
  };
  return (evidence) => Array.isArray(evidence.from) && evidence.from.length > 0 && evidence.from.every(covers);
}

function digest(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) hash = Math.imul(hash ^ value.charCodeAt(index), 16777619);
  return (hash >>> 0).toString(36);
}

function slug(value: string, most = 90): string {
  const clean = value.trim().replace(/[^\w.:@/-]+/g, '-').replace(/^-+|-+$/g, '');
  return clean.length > most || !clean ? `${clean.slice(0, most)}~${digest(value)}` : clean;
}

/** The part of a result's name that says which tool brought it; a newer import of the same tool answers the older one. */
export function importIdentity(report: Pick<ImportedReport, 'tool' | 'name'>): string {
  return report.tool === 'sarif' ? `import.sarif.${slug(report.name.toLowerCase(), 40)}` : `import.${report.tool}`;
}

const SECRET_WEAKNESSES = new Set(['798', '259', '321', '312', '522', '540', '615']);
const RISK_OF_AREA: Partial<Record<ScanArea, OwaspRisk>> = { updates: 'A03', encryption: 'A04', exposure: 'A02', secrets: 'A07', configuration: 'A02' };
const BASE_AREA: Record<ImportTool, ScanArea> = { zap: 'web', burp: 'web', nuclei: 'web', testssl: 'encryption', nmap: 'exposure', nessus: 'configuration', openvas: 'configuration', trivy: 'configuration', sarif: 'web', table: 'configuration' };

function placedIn(tool: ImportTool, item: ImportedFinding): { area: ScanArea; owasp: OwaspRisk | null } {
  const risk = owaspOfWeakness(item.cwe);
  if (item.pack || item.packaged) return { area: 'updates', owasp: 'A03' };
  if (item.cwe.some((id) => SECRET_WEAKNESSES.has(id))) return { area: 'secrets', owasp: risk ?? 'A07' };
  if (tool === 'nmap' || tool === 'testssl') return { area: item.cve.length && tool === 'nmap' ? 'updates' : BASE_AREA[tool], owasp: risk ?? RISK_OF_AREA[BASE_AREA[tool]] ?? null };
  if (!risk && item.cve.length && (tool === 'nessus' || tool === 'openvas')) return { area: 'updates', owasp: 'A03' };
  const area = areaOfRisk(risk, BASE_AREA[tool]);
  return { area, owasp: risk ?? RISK_OF_AREA[area] ?? null };
}

function fixedVersionOf(items: readonly ImportedFinding[]): string {
  const installed = items[0].pack?.version ?? '';
  const needed = items.map((item) => {
    const options = (item.pack?.fixed ?? '').split(/[\s,]+/).filter(Boolean).sort(compareVersions);
    return options.find((version) => !installed || compareVersions(version, installed) > 0) ?? '';
  });
  if (needed.some((version) => !version)) return '';
  return needed.sort(compareVersions).pop() ?? '';
}

const unique = <T>(items: readonly T[], most: number) => [...new Set(items)].slice(0, most);

function packTexts(items: readonly ImportedFinding[]): { name: string; about: string; fix: string } {
  const pack = items[0].pack!;
  const fixed = fixedVersionOf(items);
  const sorted = [...items].sort((a, b) => RATINGS.indexOf(a.rating) - RATINGS.indexOf(b.rating));
  return {
    name: coded('security.import.package', { name: `${pack.name} ${pack.version}`.trim(), count: items.length }),
    about: sorted.slice(0, 40).map((item) => `- ${item.title}`).join('\n'),
    fix: fixed ? coded('security.import.packageFix', { name: pack.name, version: pack.version || '?', fixed }) : coded('security.import.packageWait', { name: pack.name }),
  };
}

export interface ImportOptions {
  mapping: PlaceMapping;
  notes: boolean;
}

/** One row per resource and kind of problem, with every place it was seen at; packages are put together, whatever the number of their known holes. */
export function importRows(report: ImportedReport, targets: readonly ImportTarget[], options: ImportOptions): ImportRow[] {
  const identity = importIdentity(report);
  const automatic = placer(report, targets);
  const groups = new Map<string, { resourceId: string | null; subject: string; rule: string; items: ImportedFinding[] }>();
  for (const item of report.findings) {
    if (item.rating === 'info' && !options.notes) continue;
    const key = placeKey(item);
    const resourceId = Object.hasOwn(options.mapping, key) ? options.mapping[key] : automatic(key, item.port);
    if (resourceId === LEFT_OUT) continue;
    const subject = resourceId === null ? labelOf(key).slice(0, 200) : '';
    const rule = item.pack ? `pkg:${slug(`${item.pack.name}@${item.pack.version}`)}` : slug(item.rule || item.title);
    const id = `${resourceId ?? ''}|${subject}|${rule}`;
    const group = groups.get(id) ?? { resourceId, subject, rule, items: [] };
    group.items.push(item);
    groups.set(id, group);
  }
  return [...groups.values()].map((group): ImportRow => {
    const { items } = group;
    const lead = [...items].sort((a, b) => RATINGS.indexOf(a.rating) - RATINGS.indexOf(b.rating))[0];
    const { area, owasp } = placedIn(report.tool, lead);
    const severity = items.map((item) => importedSeverity(item.rating, item.packaged)).reduce((worst, item) => (severityRank(item) > severityRank(worst) ? item : worst));
    const told = lead.pack ? packTexts(items) : { name: lead.title, about: lead.about, fix: lead.fix };
    const places = unique(items.map((item) => (item.pack ? item.detail || item.place : item.place)).filter(Boolean), 100);
    const check = `${identity}.${group.rule}`;
    const origins = unique(items.map(originOf), ORIGINS_MOST + 1);
    const details = unique(items.map((item) => item.detail).filter((detail) => detail && !alreadyShown(items, detail)), 10);
    return {
      resourceId: group.resourceId,
      check,
      subject: group.subject,
      area,
      severity,
      params: { rule: IMPORT_RULE, check, name: told.name.slice(0, 400), tool: report.name || 'CSV', count: items.length, place: (places[0] ?? group.subject).slice(0, 300), rating: lead.rating, ...(owasp ? { owasp } : {}) },
      evidence: {
        from: origins.length > ORIGINS_MOST ? [EVERYWHERE] : origins,
        ...(told.about ? { about: told.about.slice(0, 6_000) } : {}),
        ...(told.fix ? { fix: told.fix.slice(0, 4_000) } : {}),
        ...(places.length ? { places: places.map((place) => place.slice(0, 300)) } : {}),
        ...(details.length ? { seen: details.map((detail) => detail.slice(0, 400)) } : {}),
        ...(lead.score !== null ? { cvss: Math.max(...items.map((item) => item.score ?? 0)) } : {}),
        ...(items.some((item) => item.cwe.length) ? { cwe: unique(items.flatMap((item) => item.cwe), 10) } : {}),
        ...(items.some((item) => item.cve.length) ? { cve: unique(items.flatMap((item) => item.cve), 60) } : {}),
        ...(items.some((item) => item.links.length) ? { links: unique(items.flatMap((item) => item.links), 12) } : {}),
      },
    };
  });
}

function alreadyShown(items: readonly ImportedFinding[], detail: string): boolean {
  return items.some((item) => item.place === detail || (item.pack !== null && item.detail === detail));
}
