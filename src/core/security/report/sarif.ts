import { blocksMarkdown } from '../../documents/markdown';
import { lowered } from '../../documents/model';
import type { Severity } from '../../rules/types';
import { isSecurityCheck } from '../checks';
import { evidenceLines } from '../evidence';
import { slug } from '../guides/model';
import { referencesOf } from '../references';
import { owaspOfResult, resultAbout, resultFixes, resultMessage, resultTitle } from '../results';
import type { ScanResultRow } from '../scans';
import { stepKey } from '../scans';
import { problemBlocks } from './document';
import type { ReportData, ReportWords } from './model';
import type { ReportProblem } from './problems';
import { reportProblems } from './problems';

export const SARIF_SCHEMA = 'https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json';

const LEVEL: Record<Severity, 'error' | 'warning' | 'note'> = { CRIT: 'error', WARN: 'warning', INFO: 'note' };
const SCORE: Record<Severity, string> = { CRIT: '9.5', WARN: '6.5', INFO: '3.0' };
const RATED: Record<string, string> = { critical: '9.5', high: '8.0', medium: '5.5', low: '3.0', info: '0.0' };
const KIND = { fail: 'fail', pass: 'pass', error: 'open', skip: 'notApplicable' } as const;
const PLACES_MOST = 100;

type Json = Record<string, unknown>;

const ruleId = (row: Pick<ScanResultRow, 'check' | 'rule' | 'state'>) => (row.state === 'fail' && isSecurityCheck(row.check) && row.rule !== row.check ? `${row.check}/${row.rule}` : row.check);

function scoreOf(row: ScanResultRow): string {
  const cvss = row.evidence.cvss;
  if (typeof cvss === 'number' && cvss > 0 && cvss <= 10) return cvss.toFixed(1);
  return (typeof row.params.rating === 'string' && RATED[row.params.rating]) || SCORE[row.severity ?? 'INFO'];
}

const uri = (path: string) => encodeURI(path).replace(/[#?]/g, encodeURIComponent);

/** Where a result belongs: the files a check named line by line, else the site's address, else the resource. */
function locationsOf(row: ScanResultRow, data: ReportData): Json[] {
  const site = row.resourceId ? data.subjects[row.resourceId]?.sites[0] : undefined;
  const logical = [{ name: row.resourceId === null ? data.project : row.resourceName, kind: row.resourceId === null ? 'project' : row.resourceKind, ...(row.subject ? { fullyQualifiedName: `${row.resourceName}/${row.subject}` } : {}) }];
  const files = (Array.isArray(row.evidence.places) ? row.evidence.places : []).filter((place): place is { file: string; line?: number; repository?: string } => Boolean(place) && typeof place === 'object' && typeof (place as Json).file === 'string');
  if (files.length) {
    return files.slice(0, PLACES_MOST).map((place) => ({
      physicalLocation: {
        artifactLocation: { uri: uri(place.file.startsWith('/') ? `file://${place.file}` : [place.repository, place.file].filter(Boolean).join('/')) },
        ...(typeof place.line === 'number' && place.line > 0 ? { region: { startLine: place.line } } : {}),
      },
      logicalLocations: logical,
    }));
  }
  return [{ physicalLocation: { artifactLocation: { uri: site ?? `${row.resourceId === null ? 'project' : 'resources'}/${slug(row.resourceId === null ? data.project : row.resourceName)}` } }, logicalLocations: logical }];
}

function ruleOf(row: ScanResultRow, problem: ReportProblem | undefined, data: ReportData, words: ReportWords): Json {
  const { say } = words;
  const failing: ScanResultRow = { ...row, state: 'fail' };
  const references = problem?.references ?? referencesOf(row.check);
  const owasp = owaspOfResult(row);
  const steps = problem?.steps ?? (row.state === 'fail' ? resultFixes(row, say) : []);
  const about = resultAbout(failing, say) || say(`rule.${row.rule}.about`) || resultTitle(row, say);
  const plain = [about, ...steps.map((step, index) => `${index + 1}. ${step}`)].join('\n');
  const helpUri = problem?.links[0]?.url ?? references[0]?.url;
  return {
    id: ruleId(row),
    shortDescription: { text: row.state === 'fail' ? resultTitle(row, say) : say(`rule.${row.rule}.title`) || resultTitle(row, say) },
    fullDescription: { text: about },
    help: { text: plain, ...(problem ? { markdown: blocksMarkdown(lowered(problemBlocks(problem, data, words), -2)) } : {}) },
    ...(helpUri ? { helpUri } : {}),
    defaultConfiguration: { level: LEVEL[row.severity ?? 'INFO'] },
    properties: {
      tags: ['security', ...(owasp ? [`OWASP-${owasp}:2025`] : []), ...references.map((reference) => (reference.standard === 'cwe' ? `external/cwe/cwe-${reference.id}` : reference.label))],
      'security-severity': scoreOf(row),
    },
  };
}

/** The report as SARIF 2.1.0, which code hosts, editors and other security tools read. */
export function reportSarif(data: ReportData, words: ReportWords, version: string): Json {
  const { say } = words;
  const problems = new Map(reportProblems(data.results, data.subjects, words).map((problem) => [problem.key, problem]));
  const rows = data.results.filter((row) => data.contents === 'all' || row.state === 'fail' || row.state === 'error');
  const rules = new Map<string, Json>();
  for (const row of [...rows].sort((a, b) => Number(b.state === 'fail') - Number(a.state === 'fail'))) {
    const id = ruleId(row);
    if (!rules.has(id)) rules.set(id, ruleOf(row, row.state === 'fail' ? problems.get(stepKey(row)) : undefined, data, words));
  }
  const order = [...rules.keys()];
  const risks = new Map(data.risks.map((risk) => [`${risk.check}|${risk.resourceName}`, risk]));
  return {
    $schema: SARIF_SCHEMA,
    version: '2.1.0',
    runs: [
      {
        tool: { driver: { name: 'wizmoni', semanticVersion: version, informationUri: 'https://github.com/ChessWizard/wizmoni', language: words.language, rules: [...rules.values()] } },
        language: words.language,
        ...(data.run ? { automationDetails: { id: `wizmoni/${slug(data.project)}/${data.run.id}` } } : {}),
        invocations: [
          {
            executionSuccessful: !data.run || data.run.status === 'SUCCEEDED' || data.run.status === 'PARTIAL',
            ...(data.run ? { startTimeUtc: new Date(data.run.startedAt).toISOString() } : {}),
            ...(data.run?.finishedAt ? { endTimeUtc: new Date(data.run.finishedAt).toISOString() } : {}),
          },
        ],
        results: rows.map((row) => {
          const risk = risks.get(`${row.check}|${row.resourceName}`);
          const found = evidenceLines(row, words).map((line) => `${line.label ? `${line.label}: ` : ''}${line.values.join('; ')}`);
          const said = resultMessage(row, say) || resultTitle(row, say);
          return {
            ruleId: ruleId(row),
            ruleIndex: order.indexOf(ruleId(row)),
            kind: KIND[row.state],
            level: row.state === 'fail' ? LEVEL[row.severity ?? 'INFO'] : 'none',
            message: { text: row.state === 'fail' && found.length ? `${said}\n${found.join('\n')}` : said },
            locations: locationsOf(row, data),
            ...(data.link ? { hostedViewerUri: data.link } : {}),
            partialFingerprints: { 'wizmoniResult/v1': [row.check, row.resourceId ?? 'project', row.subject].join(':') },
            ...(row.accepted ? { suppressions: [{ kind: 'external', status: 'accepted', ...(risk?.note ? { justification: risk.note } : {}) }] } : {}),
            properties: { resource: row.resourceId === null ? data.project : row.resourceName, area: row.area, checkedAt: new Date(row.at).toISOString() },
          };
        }),
      },
    ],
  };
}
