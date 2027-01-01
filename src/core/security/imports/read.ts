import { parseTable, tableSeparator } from '../../files/model';
import { headingAt, readSarif, readTable } from './code';
import type { ImportedReport, Raw } from './model';
import { ImportRefused, list, raw } from './model';
import { readNessus, readNmap, readOpenvas, readTrivy } from './servers';
import { readBurp, readNuclei, readTestssl, readZapJson, readZapXml } from './web';
import { rootName } from './xml';

const TOP_LINES = 40;

const XML_READERS: Record<string, (source: string) => ImportedReport> = {
  OWASPZAPReport: readZapXml,
  issues: readBurp,
  nmaprun: readNmap,
  NessusClientData_v2: readNessus,
  report: readOpenvas,
  get_reports_response: readOpenvas,
};

function lines(source: string): unknown[] | null {
  const out: unknown[] = [];
  for (const line of source.split('\n')) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      return null;
    }
  }
  return out.length ? out : null;
}

function isNuclei(value: unknown): boolean {
  const item = raw(value);
  return 'template-id' in item || 'templateID' in item;
}

function readObject(value: Raw): ImportedReport | null {
  if (Array.isArray(value.runs)) return readSarif(value);
  if ('site' in value && ('@version' in value || '@generated' in value || list(value.site).some((site) => '@name' in raw(site)))) return readZapJson(value);
  if ('scanResult' in value) return readTestssl(value);
  if ('Results' in value || 'ArtifactName' in value || 'ClusterName' in value) return readTrivy(value);
  return isNuclei(value) ? readNuclei([value]) : null;
}

/** Reads the result file of another security tool; the tool is known by the shape of the file, never by its name. */
export function readImport(source: string, fileName: string): ImportedReport {
  const start = source.replace(/^\uFEFF/, '').trimStart();
  if (!start) throw new ImportRefused('security.import.error.empty');
  if (start.startsWith('<')) {
    const reader = XML_READERS[rootName(start)];
    if (!reader) throw new ImportRefused('security.import.error.unknown');
    try {
      return reader(start);
    } catch (error) {
      if (error instanceof ImportRefused) throw error;
      throw new ImportRefused('security.import.error.unreadable');
    }
  }
  if (start.startsWith('{') || start.startsWith('[')) {
    let value: unknown;
    try {
      value = JSON.parse(start);
    } catch {
      value = lines(start);
    }
    if (value === null || value === undefined) throw new ImportRefused('security.import.error.unreadable');
    if (Array.isArray(value)) {
      if (!value.length) throw new ImportRefused('security.import.error.empty');
      if (value.some(isNuclei)) return readNuclei(value);
      if (value.some((item) => 'severity' in raw(item) && 'finding' in raw(item))) return readTestssl(value);
      throw new ImportRefused('security.import.error.unknown');
    }
    const report = readObject(raw(value));
    if (!report) throw new ImportRefused('security.import.error.unknown');
    return report;
  }
  const top = start.split('\n', TOP_LINES).join('\n');
  const separator = [tableSeparator(start, fileName), ',' as const, ';' as const, '\t' as const].find((mark) => headingAt(parseTable(top, mark)) >= 0);
  if (!separator) throw new ImportRefused(/[,;\t]/.test(top) ? 'security.import.error.columns' : 'security.import.error.unknown');
  return readTable(parseTable(start, separator));
}
