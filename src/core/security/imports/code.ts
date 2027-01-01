import type { ImportedFinding, ImportedReport, Raw } from './model';
import { readTestssl } from './web';
import { ImportRefused, cveIn, cweIn, finding, linksIn, list, lookedAt, placeOf, ratingOf, raw, scoreOf, scoreRating, text } from './model';

const LEVEL = { error: 'high', warning: 'medium', note: 'low', none: 'info' } as const;

function sarifRules(run: Raw): Map<string, Raw> {
  const tool = raw(run.tool);
  const parts = [raw(tool.driver), ...list(tool.extensions).map(raw)];
  return new Map(parts.flatMap((part) => list(part.rules).map(raw).map((rule): [string, Raw] => [text(rule.id), rule])));
}

const said = (value: unknown): string => text(raw(value).markdown) || text(raw(value).text);

function sarifFinding(result: Raw, rules: Map<string, Raw>, driver: Raw): ImportedFinding | null {
  const kind = text(result.kind);
  if (['pass', 'notApplicable', 'informational', 'open'].includes(kind) || list(result.suppressions).length) return null;
  const index = Number(result.ruleIndex ?? raw(result.rule).index);
  const id = text(result.ruleId) || text(raw(result.rule).id) || text(raw(list(driver.rules)[index]).id);
  const rule = rules.get(id) ?? raw(list(driver.rules)[index]);
  const properties = raw(rule.properties);
  const tags = list(properties.tags).map(text).join(' ');
  const score = scoreOf(properties['security-severity'] ?? raw(result.properties)['security-severity']);
  const level = (text(result.level) || text(raw(rule.defaultConfiguration).level) || 'warning') as keyof typeof LEVEL;
  const place = raw(list(result.locations)[0]);
  const physical = raw(place.physicalLocation);
  const uri = text(raw(physical.artifactLocation).uri);
  const line = text(raw(physical.region).startLine);
  const logical = text(raw(list(place.logicalLocations)[0]).fullyQualifiedName);
  const web = /^https?:/i.test(uri);
  const message = said(result.message);
  const about = said(rule.fullDescription) || said(rule.shortDescription);
  const help = said(rule.help);
  return finding({
    rule: id || message.slice(0, 80),
    title: said(rule.shortDescription) || text(rule.name) || message.split('\n')[0].slice(0, 200) || id,
    rating: score === null ? (LEVEL[level] ?? 'medium') : scoreRating(score),
    packaged: /^(CVE|GHSA)-/i.test(id) || /vulnerability|dependency/i.test(tags),
    about,
    fix: help === about ? '' : help.slice(0, 4_000),
    place: uri ? `${uri}${line ? `:${line}` : ''}` : logical,
    ...(web ? placeOf(uri) : {}),
    detail: message.slice(0, 600),
    cwe: cweIn(`${tags} ${list(properties.cwe).map(text).join(' ')} ${list(result.taxa).map((item) => `${text(raw(raw(item).toolComponent).name)}-${text(raw(item).id)}`).join(' ')}`),
    cve: cveIn(`${id} ${message}`),
    score,
    links: linksIn(text(rule.helpUri)),
  });
}

export function readSarif(value: Raw): ImportedReport {
  const runs = list(value.runs).map(raw);
  const driver = raw(raw(runs[0]?.tool).driver);
  const report: ImportedReport = { tool: 'sarif', name: text(driver.fullName) || text(driver.name) || 'SARIF', version: text(driver.semanticVersion) || text(driver.version), at: null, places: [], findings: [] };
  for (const run of runs) {
    const rules = sarifRules(run);
    const own = raw(raw(run.tool).driver);
    const artifact = text(raw(list(run.versionControlProvenance)[0]).repositoryUri);
    const found = list(run.results).flatMap((item) => sarifFinding(raw(item), rules, own) ?? []).map((item) => ({ ...item, artifact }));
    for (const item of found) if (item.host) lookedAt(report, { host: item.host }, item.port === null ? null : [item.port]);
    if (!found.length || found.some((item) => !item.host)) lookedAt(report, { artifact }, null);
    report.findings.push(...found);
  }
  return report;
}

const COLUMNS = {
  title: ['title', 'name', 'finding', 'vulnerability', 'issue', 'baslik', 'bulgu', 'zafiyet', 'acik'],
  severity: ['severity', 'risk', 'rating', 'level', 'onem', 'seviye', 'kritiklik', 'risk seviyesi', 'onem derecesi'],
  host: ['host', 'target', 'asset', 'url', 'address', 'ip', 'location', 'hedef', 'varlik', 'adres', 'sunucu'],
  about: ['description', 'details', 'summary', 'aciklama', 'detay', 'ozet'],
  fix: ['solution', 'remediation', 'recommendation', 'fix', 'mitigation', 'cozum', 'oneri', 'duzeltme'],
  reference: ['reference', 'references', 'link', 'cve', 'cwe', 'referans', 'kaynak'],
  score: ['cvss', 'cvss score', 'score', 'cvss puani', 'puan'],
  id: ['id', 'ref', 'no', 'bulgu no'],
} as const;
type Column = keyof typeof COLUMNS;
const HEADING_WITHIN = 30;

const plain = (value: string) => value.toLowerCase().replaceAll('ı', 'i').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

const namesColumn = (head: readonly string[], column: Column) => head.some((name) => (COLUMNS[column] as readonly string[]).includes(name));

/** The row that names the columns; lists written by hand often have a title and a date above it. */
export function headingAt(rows: readonly (readonly string[])[]): number {
  return rows.slice(0, HEADING_WITHIN).findIndex((row) => {
    const head = row.map(plain);
    return (namesColumn(head, 'title') && namesColumn(head, 'severity')) || (head.includes('fqdn ip') && head.includes('finding'));
  });
}

/** Findings of a penetration test kept as a table: one row per finding, columns found by their English or Turkish names. */
export function readTable(table: readonly (readonly string[])[]): ImportedReport {
  const rows = table.slice(Math.max(0, headingAt(table)));
  const head = (rows[0] ?? []).map(plain);
  if (head.includes('fqdn ip') && head.includes('finding')) return readTestssl(rows.slice(1).map((row) => Object.fromEntries(head.map((name, index) => [name === 'fqdn ip' ? 'ip' : name, row[index] ?? '']))));
  const at = Object.fromEntries((Object.keys(COLUMNS) as Column[]).map((column) => [column, head.findIndex((name) => (COLUMNS[column] as readonly string[]).includes(name))])) as Record<Column, number>;
  if (at.title < 0 || at.severity < 0) throw new ImportRefused('security.import.error.columns');
  const cell = (row: readonly string[], column: Column) => (at[column] < 0 ? '' : (row[at[column]] ?? '').trim());
  const report: ImportedReport = { tool: 'table', name: '', version: '', at: null, places: [], findings: [] };
  for (const row of rows.slice(1)) {
    const title = cell(row, 'title');
    if (!title) continue;
    const id = cell(row, 'id');
    const reference = cell(row, 'reference');
    const score = scoreOf(cell(row, 'score').replace(',', '.'));
    const host = cell(row, 'host');
    const item = finding({ rule: /[a-z]/i.test(id) && /\d/.test(id) ? id : plain(title).replaceAll(' ', '-').slice(0, 80), title: title.slice(0, 220), rating: ratingOf(cell(row, 'severity'), score === null ? 'medium' : scoreRating(score)), about: cell(row, 'about'), fix: cell(row, 'fix'), place: host, ...placeOf(host.split(/[\s,;]+/)[0] ?? ''), cwe: cweIn(`${reference} ${title}`), cve: cveIn(`${reference} ${title}`), score, links: linksIn(reference) });
    lookedAt(report, { host: item.host }, item.host && item.port !== null ? [item.port] : null);
    report.findings.push(item);
  }
  return report;
}
