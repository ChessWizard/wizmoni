import type { Severity } from '../../rules/types';
import { SEVERITIES } from '../../rules/types';
import type { CheckState } from '../checks';
import { evidenceLines } from '../evidence';
import { referenceText, referencesOf } from '../references';
import { owaspOfResult, resultAbout, resultFixes, resultMessage, resultTitle } from '../results';
import type { ScanResultRow } from '../scans';
import { postureOf } from '../scans';
import { testingCoverage } from './coverage';
import { reportTitle } from './document';
import { placeName } from '../guides';
import type { ReportData, ReportWords } from './model';
import type { ReportProblem } from './problems';
import { reportProblems } from './problems';

export type TableValue = string | number | { time: number } | null;

export interface ReportSheet {
  key: 'summary' | 'plan' | 'results' | 'attacks' | 'sources' | 'blocks' | 'coverage';
  name: string;
  head: string[];
  rows: TableValue[][];
}

const STATE_ORDER: readonly CheckState[] = ['fail', 'error', 'pass', 'skip'];
const LONGEST_CELL = 30_000;

const rank = (row: ScanResultRow) => STATE_ORDER.indexOf(row.state) * 10 + (row.accepted ? 5 : 0) + (row.severity ? SEVERITIES.length - SEVERITIES.indexOf(row.severity) : 4);

const wanted = (data: ReportData) => data.results.filter((row) => data.contents === 'all' || row.state === 'fail' || row.state === 'error').sort((a, b) => rank(a) - rank(b) || a.resourceName.localeCompare(b.resourceName) || a.check.localeCompare(b.check));

const linksOf = (row: ScanResultRow, problems: ReadonlyMap<string, ReportProblem>) => (row.state === 'fail' ? (problems.get(`${row.check}|${row.rule}`)?.links.map((link) => link.url) ?? []) : []);

/** The lines that put a problem right, as plain text for one cell. */
function linesFor(row: ScanResultRow, problems: ReadonlyMap<string, ReportProblem>, words: ReportWords): string {
  if (row.state !== 'fail') return '';
  const fix = problems.get(`${row.check}|${row.rule}`)?.fixes.find((item) => item.names.includes(row.resourceName));
  if (!fix) return '';
  return [...fix.guide.change, ...fix.guide.apply].map((item) => `# ${placeName(item, words.say)}\n${item.code}`).join('\n\n').slice(0, LONGEST_CELL);
}

const RESULT_COLUMNS = ['severity', 'state', 'resource', 'kind', 'area', 'check', 'found', 'evidence', 'why', 'steps', 'lines', 'when', 'owasp', 'standards', 'links', 'key', 'subject', 'at'] as const;

export function resultsSheet(data: ReportData, words: ReportWords, problems = reportProblems(data.results, data.subjects, words)): ReportSheet {
  const { say } = words;
  const known = new Map(problems.map((problem) => [problem.key, problem]));
  return {
    key: 'results',
    name: say('security.report.sheet.results'),
    head: RESULT_COLUMNS.map((column) => say(`security.report.column.${column}`)),
    rows: wanted(data).map((row) => {
      const problem = row.state === 'fail' && !row.accepted ? known.get(`${row.check}|${row.rule}`) : undefined;
      const owasp = owaspOfResult(row);
      return [
        row.severity && row.state === 'fail' ? say(`severity.${row.severity}`) : '',
        row.accepted ? say('security.report.accepted') : say(`scan.state.${row.state}`),
        row.resourceId === null ? say('security.result.project') : row.resourceName,
        row.resourceKind === 'project' ? '' : say(`kind.${row.resourceKind}`),
        say(`scan.area.${row.area}`),
        resultTitle(row, say),
        resultMessage(row, say),
        evidenceLines(row, words).map((line) => (line.label ? `${line.label}: ${line.values.join('; ')}` : line.values.join('; '))).join('\n').slice(0, LONGEST_CELL),
        row.state === 'fail' ? resultAbout(row, say) : '',
        row.state === 'fail' ? resultFixes(row, say).map((step, index) => `${index + 1}. ${step}`).join('\n') : '',
        linesFor(row, known, words),
        problem ? say(`scan.term.${problem.term}`) : '',
        owasp ? `${owasp} ${say(`scan.owasp.${owasp}`)}` : '',
        (problem?.references ?? referencesOf(row.check)).map(referenceText).join('\n'),
        linksOf(row, known).join('\n'),
        row.check,
        row.subject,
        { time: row.at },
      ];
    }),
  };
}

function summarySheet(data: ReportData, words: ReportWords): ReportSheet {
  const { say } = words;
  const posture = postureOf(data.results.map((row) => ({ ...row, state: row.accepted ? ('pass' as const) : row.state })));
  const { run } = data;
  const rows: TableValue[][] = [
    [say('documents.fact.project'), data.project],
    [say('security.report.column.report'), reportTitle(data, words)],
    [say('documents.fact.at'), { time: data.at }],
    ...(run ? [[say('documents.fact.started'), { time: run.startedAt }], [say('documents.fact.status'), say(`scan.status.${run.status}`)], [say('security.report.fact.depth'), say(`scan.depth.${run.depth}`)]] : []),
    ...(['CRIT', 'WARN', 'INFO'] as const).map((severity: Severity) => [say(`severity.${severity}`), severity === 'CRIT' ? posture.crit : severity === 'WARN' ? posture.warn : posture.info]),
    [say('scan.state.pass'), posture.passed],
    [say('scan.state.error'), posture.unread],
    [say('scan.state.skip'), posture.skipped],
    ...posture.areas.map((item) => [`${say('security.report.col.area')}: ${say(`scan.area.${item.area}`)}`, say('security.report.passedOf', { passed: words.number(item.passed), total: words.number(item.passed + item.failed) })]),
    ...posture.owasp.map((item) => [`${item.risk} ${say(`scan.owasp.${item.risk}`)}`, say('security.report.passedOf', { passed: words.number(item.passed), total: words.number(item.passed + item.failed) })]),
  ];
  return { key: 'summary', name: say('security.report.summary'), head: [say('security.report.column.name'), say('security.report.column.value')], rows };
}

function planSheet(problems: readonly ReportProblem[], words: ReportWords): ReportSheet {
  const { say } = words;
  return {
    key: 'plan',
    name: say('security.plan.title'),
    head: ['#', ...['check', 'severity', 'when', 'places', 'where', 'steps', 'owasp', 'standards'].map((column) => say(`security.report.column.${column}`))],
    rows: problems.map((problem) => [
      problem.number,
      problem.title,
      say(`severity.${problem.severity}`),
      say(`scan.term.${problem.term}`),
      problem.places.length,
      [...new Set(problem.places.map((place) => (place.target.resourceId === null ? say('security.result.project') : place.name)))].join(', '),
      problem.steps.map((step, index) => `${index + 1}. ${step}`).join('\n'),
      problem.owasp ? `${problem.owasp} ${say(`scan.owasp.${problem.owasp}`)}` : '',
      problem.references.map(referenceText).join('\n'),
    ]),
  };
}

function attackSheets(data: ReportData, words: ReportWords): ReportSheet[] {
  const { say } = words;
  const attacks = data.attacks ?? [];
  if (!attacks.length) return [];
  const column = (key: string) => say(`security.report.column.${key}`);
  return [
    {
      key: 'attacks',
      name: say('security.report.attacks'),
      head: [column('kind'), column('resource'), column('severity'), say('attack.col.stage'), say('attack.col.status'), say('documents.fact.started'), say('attack.col.seen'), say('attack.col.requests'), say('attack.col.addresses'), say('attack.col.answered')],
      rows: attacks.map((attack) => [say(`attack.type.${attack.type}`), attack.resourceName, say(`severity.${attack.severity}`), say(`attack.stage.${attack.stage}`), say(`attack.status.${attack.status}`), { time: attack.startedAt }, { time: attack.lastSeenAt }, attack.requests, attack.addresses, attack.routes.reduce((sum, route) => sum + route.answered, 0)]),
    },
    {
      key: 'sources',
      name: say('security.report.sheet.sources'),
      head: [say('attack.col.address'), column('kind'), column('resource'), say('attack.col.requests'), say('attack.col.agent'), say('attack.col.seen')],
      rows: attacks.flatMap((attack) => attack.sources.map((source) => [source.address, say(`attack.type.${attack.type}`), attack.resourceName, source.requests, source.agent, { time: source.lastAt }])),
    },
  ];
}

function blocksSheet(data: ReportData, words: ReportWords): ReportSheet[] {
  const { say } = words;
  if (!data.blocks.length) return [];
  return [
    {
      key: 'blocks',
      name: say('security.report.blocks'),
      head: [say('security.block.col.address'), say('security.block.col.where'), say('security.block.col.status'), say('documents.fact.at'), say('security.block.col.until'), say('security.block.col.by'), say('security.report.col.reason')],
      rows: data.blocks.map((block) => [block.address, [say(`security.block.method.${block.method}`) || block.method, block.place].filter(Boolean).join(': '), say(`security.block.status.${block.standing}`) || block.status, { time: block.createdAt }, block.expiresAt === null ? say('security.report.noEnd') : { time: block.expiresAt }, block.by ?? '', block.reason]),
    },
  ];
}

function coverageSheet(data: ReportData, words: ReportWords): ReportSheet {
  const { say } = words;
  return {
    key: 'coverage',
    name: say('security.report.sheet.coverage'),
    head: ['WSTG', say('security.report.col.tests'), say('security.report.column.group'), say('security.report.column.state'), say('security.report.col.checks'), say('security.report.column.links')],
    rows: testingCoverage(data.results).flatMap((group) => group.tests.map((test) => [test.id, test.name, group.name, say(`security.report.coverage.${test.state}`), test.checks.map((check) => say(`scan.check.${check}`)).join('\n'), test.url])),
  };
}

/** The report as the sheets of a workbook. */
export function reportSheets(data: ReportData, words: ReportWords): ReportSheet[] {
  if (data.subject === 'attack') return [...attackSheets(data, words), ...blocksSheet(data, words)];
  const problems = reportProblems(data.results, data.subjects, words);
  return [summarySheet(data, words), planSheet(problems, words), resultsSheet(data, words, problems), ...attackSheets(data, words), ...blocksSheet(data, words), ...(data.run?.source ? [] : [coverageSheet(data, words)])];
}

/** The one table a CSV file can hold: the results, or for one attack the addresses it came from. */
export function reportTable(data: ReportData, words: ReportWords): ReportSheet {
  if (data.subject !== 'attack') return resultsSheet(data, words);
  return attackSheets(data, words).find((sheet) => sheet.key === 'sources') ?? { key: 'sources', name: '', head: [], rows: [] };
}
