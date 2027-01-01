import { describe, expect, it } from 'vitest';
import { blocksMarkdown } from '@/core/documents/markdown';
import { headingsOf } from '@/core/documents/model';
import { ruleMeta } from '@/core/rules/catalog';
import { TESTING_GUIDE } from '@/core/security/references';
import { coverageCounts, testingCoverage } from '@/core/security/report/coverage';
import { reportDocument, reportTitle } from '@/core/security/report/document';
import { reportJson } from '@/core/security/report/json';
import type { ReportData, ReportWords } from '@/core/security/report/model';
import { attackAdvice, attackRule, groupedGuides, reportProblems, sharedSteps } from '@/core/security/report/problems';
import { reportSarif } from '@/core/security/report/sarif';
import { reportSheets, reportTable } from '@/core/security/report/tables';
import { REPORT_FORMATS, REPORT_MEDIA, reportFormatsFor, reportHref, scanReportSchema } from '@/core/security/report-settings';
import type { Look } from '@/services/documents/render';
import { officeKind, officeText, workbookRows } from '@/services/files/office';
import { makeReport } from '@/services/security/report-files';
import { hasKey, translateDynamic } from '@/shared/i18n/translate';
import { pdfLinks, pdfWords } from './helpers/documents';
import { REPORT_ATTACKS, failingResults, reportData, reportSubjects, resultRow } from './helpers/security-report';
import { SAMPLE_NOW } from './helpers/security-samples';

const LOCALES = ['en', 'tr'] as const;
type Locale = (typeof LOCALES)[number];

/** The words of a report, with a note of every text that was asked for and does not exist. */
function wordsIn(locale: Locale, missing: Set<string> = new Set()): ReportWords {
  return {
    language: locale,
    say: (key, params) => {
      if (/^[a-z][\w-]*(?:\.[\w-]+)+$/i.test(key) && !hasKey(key)) missing.add(key);
      return translateDynamic(locale, key, params);
    },
    number: (value) => String(value),
    percent: (share) => `${Math.round(share * 100)} %`,
    moment: (at) => new Date(at).toISOString().slice(0, 16),
    duration: (ms) => `${Math.round(ms / 1000)} s`,
  };
}

const look = (locale: Locale): Look => ({ brand: 'Acme', base: 'https://console.acme.test', locale, at: SAMPLE_NOW, timeZone: 'Europe/Istanbul' });
const attackReport = (): ReportData => reportData({ subject: 'attack', name: 'Edge proxy', run: null, results: [], attacks: REPORT_ATTACKS.slice(0, 1), attacksSince: null, risks: [] });
const posture = (): ReportData => reportData({ subject: 'posture', name: 'Acme Shop', run: null });
const markdown = (data: ReportData, words: ReportWords) => blocksMarkdown(reportDocument(data, words).blocks);
const everything = (data: ReportData, words: ReportWords) => [markdown(data, words), JSON.stringify(reportJson(data, words)), JSON.stringify(reportSarif(data, words, '1.0.0')), JSON.stringify(reportSheets(data, words))];

describe('the texts of a report', () => {
  it.each(LOCALES)('exist and have no place left to fill (%s)', (locale) => {
    const missing = new Set<string>();
    const words = wordsIn(locale, missing);
    const reports = [reportData(), reportData({ contents: 'problems' }), reportData({ results: failingResults(), attacks: REPORT_ATTACKS }), posture(), attackReport()];
    const told = reports.flatMap((data) => everything(data, words));
    const holes = told.flatMap((text) => [...text.matchAll(/[^\n"]{0,60}(?<![{$])\{(?:resource|count|name|items|account|ports|date|days|value|total|passed|names|from|project|address|route|type|requests|opened|resolved|covered)\}(?!\})[^\n"]{0,30}/g)].map((match) => match[0]));
    expect([...missing].filter((key) => /^(?:security|scan|rule|attack|documents|severity|kind|files|common)\./.test(key))).toEqual([]);
    expect(holes).toEqual([]);
    expect(told.join('\n')).not.toMatch(/\[object Object\]|undefined|msg:/);
  });

  it('name the scan, the project, the resource or the attack', () => {
    const words = wordsIn('en');
    expect(reportTitle(reportData(), words)).toBe('Security report: Daily security scan');
    expect(reportTitle(posture(), words)).toContain('Acme Shop');
    expect(reportTitle(attackReport(), words)).toContain('Edge proxy');
    expect(reportTitle(reportData({ name: 'Before the release' }), words)).toBe('Security report: Before the release');
  });
});

describe('what a report says about the problems', () => {
  const words = wordsIn('en');

  it('numbers them in the order they should be done, with the worst first', () => {
    const problems = reportProblems(reportData().results, reportSubjects(), words);
    expect(problems.map((problem) => problem.number)).toEqual(problems.map((_, index) => index + 1));
    const rank = { CRIT: 0, WARN: 1, INFO: 2 };
    expect(problems.map((problem) => rank[problem.severity])).toEqual(problems.map((problem) => rank[problem.severity]).sort());
    expect(problems.some((problem) => problem.check === 'security.redis.commands')).toBe(false);
  });

  it('says for every problem why it matters, what to do and which standard names it', () => {
    const problems = reportProblems(failingResults(), reportSubjects(), words);
    expect(problems.length).toBeGreaterThan(100);
    expect(problems.filter((problem) => !problem.about || !problem.steps.length || problem.places.some((place) => !place.message)).map((problem) => problem.key)).toEqual([]);
    const without = problems.filter((problem) => !problem.references.length).map((problem) => problem.check);
    expect([...new Set(without)].sort()).toEqual(['security.backup.missing', 'security.personalCredential', 'security.rotation']);
    expect(problems.filter((problem) => problem.fixes.some((fix) => fix.guide.change.length)).length).toBeGreaterThan(80);
  });

  it('puts one problem of several resources together and says the lines once where they are the same', () => {
    const [headers] = reportProblems(reportData().results, reportSubjects(), words).filter((problem) => problem.check === 'security.web.headers');
    expect(headers.places.map((place) => place.name).sort()).toEqual(['Orders API', 'Web shop']);
    const guide = headers.fixes[0].guide;
    const same = groupedGuides([{ name: 'a', guide }, { name: 'b', guide: { ...guide, verify: [{ place: 'shell', lang: 'bash', code: 'curl -I https://b.acme.dev' }] } }, { name: 'c', guide: null }]);
    expect(same).toHaveLength(1);
    expect(same[0].names).toEqual(['a', 'b']);
    expect(same[0].guide.verify).toHaveLength(guide.verify.length + 1);
    expect(sharedSteps([{ name: 'a', steps: ['Same', 'Only a'] }, { name: 'b', steps: ['Same', 'Only b', 'More'] }])).toEqual(['Same', 'a: Only a', 'b: Only b', 'More']);
  });

  it('tells how to keep the addresses of an attack out', () => {
    const [attack] = REPORT_ATTACKS;
    const advice = attackAdvice(attack, ruleMeta(attackRule(attack))!.fixes, reportSubjects()['res-proxy'], words);
    expect(advice.steps.length).toBeGreaterThan(1);
    const lines = [...advice.guide!.change, ...advice.guide!.apply].map((item) => item.code).join('\n');
    expect(lines).toContain(attack.sources[0].address);
  });
});

describe('the document', () => {
  const words = wordsIn('en');

  it('has the chapters of a scan in order, with a way back to the panel', () => {
    const document = reportDocument(reportData(), words);
    const chapters = headingsOf(document.blocks).filter((item) => item.level === 2).map((item) => item.text);
    const said = ['summary', 'problems', 'attacks', 'blocks', 'groups', 'unread', 'risks', 'passed', 'coverage'].map((key) => words.say(`security.report.${key}`));
    expect(chapters.filter((chapter) => said.includes(chapter))).toEqual(said);
    expect(markdown(reportData(), words)).toContain('[Open in the panel](https://console.acme.test/p/acme-shop/security/scans/run-1)');
    expect(markdown(reportData({ link: '' }), words)).not.toContain('Open in the panel');
    expect(document.facts.map((fact) => fact.value)).toEqual(expect.arrayContaining(['Acme Shop', 'Europe/Istanbul']));
  });

  it('leaves out what was not wanted or not looked at', () => {
    const titles = (change: Partial<ReportData>) => headingsOf(reportDocument(reportData(change), words).blocks).map((item) => item.text);
    expect(titles({ contents: 'problems' })).not.toContain(words.say('security.report.passed'));
    expect(titles({ attacks: null, attacksSince: null })).not.toContain(words.say('security.report.attacks'));
    const imported = reportData().run!;
    expect(titles({ run: { ...imported, trigger: 'import', source: { name: 'ZAP', version: '2.16.1', file: 'zap.json' } } })).not.toContain(words.say('security.report.coverage'));
  });

  it('describes at most ten attacks in full and lists the rest', () => {
    const attacks = Array.from({ length: 14 }, (_, index) => ({ ...REPORT_ATTACKS[0], id: `a${index}` }));
    const text = markdown(reportData({ attacks }), words);
    const told = headingsOf(reportDocument(reportData({ attacks }), words).blocks, 3).map((item) => item.text);
    expect(told.filter((title) => title.startsWith(`${words.say(`attack.type.${REPORT_ATTACKS[0].type}`)}:`))).toHaveLength(10);
    expect(text).toContain(words.say('security.report.attacksMore'));
  });

  it('says so when nothing was found and when nothing was looked at', () => {
    const passing = markdown(reportData({ results: [resultRow({ check: 'security.web.cors', state: 'pass' })], attacks: [], blocks: [], risks: [] }), words);
    expect(passing).toContain(words.say('security.report.verdict.none', { count: 0, total: 0 }));
    expect(markdown(reportData({ results: [], attacks: null, blocks: [], risks: [] }), words)).toContain(words.say('security.report.verdict.nothing', { count: 0, total: 0 }));
  });
});

describe('the tests of the OWASP guide', () => {
  it('are answered by our checks, open, or left to a person', () => {
    const groups = testingCoverage([
      { check: 'security.web.sql_error', state: 'fail', accepted: false },
      { check: 'security.web.cors', state: 'pass', accepted: false },
      { check: 'security.web.jwt', state: 'error', accepted: false },
    ]);
    const counts = coverageCounts(groups);
    expect(counts.total).toBe(TESTING_GUIDE.flatMap((group) => group.tests).length);
    expect(counts.failed + counts.passed + counts.unread + counts.open + counts.person).toBe(counts.total);
    expect([counts.failed, counts.passed, counts.unread].every((count) => count > 0)).toBe(true);
    expect(counts.person).toBeGreaterThan(counts.total / 2);
    const states = Object.fromEntries(groups.flatMap((group) => group.tests.map((test) => [test.name, test.state])));
    expect(states['SQL Injection']).toBe('failed');
  });
});

describe('the tables', () => {
  const words = wordsIn('en');

  it('hold every result with its lines, its steps and its standards', () => {
    const sheets = reportSheets(reportData(), words);
    expect(sheets.map((sheet) => sheet.key)).toEqual(['summary', 'plan', 'results', 'attacks', 'sources', 'blocks', 'coverage']);
    for (const sheet of sheets) expect(new Set(sheet.rows.map((row) => row.length)), sheet.key).toEqual(new Set([sheet.head.length]));
    const results = sheets.find((sheet) => sheet.key === 'results')!;
    expect(results.rows).toHaveLength(reportData().results.length);
    expect(results.rows[0][0]).toBe('Critical');
    const at = results.head.indexOf(words.say('security.report.column.lines'));
    expect(results.rows.filter((row) => String(row[at]).startsWith('# ')).length).toBeGreaterThan(5);
    expect(sheets[0].rows.some(([, value]) => typeof value === 'string' && /^\d+ of \d+ passed$/.test(value))).toBe(true);
  });

  it('hold only what needs work when that is asked for', () => {
    const states = new Set(reportTable(reportData({ contents: 'problems' }), words).rows.map((row) => row[1]));
    expect(states).toEqual(new Set([words.say('scan.state.fail'), words.say('scan.state.error'), words.say('security.report.accepted')]));
  });

  it('give an attack as the addresses it came from', () => {
    const table = reportTable(attackReport(), words);
    expect(table.key).toBe('sources');
    expect(table.rows.map((row) => row[0])).toEqual(REPORT_ATTACKS[0].sources.map((source) => source.address));
    expect(reportSheets(attackReport(), words).map((sheet) => sheet.key)).toEqual(['attacks', 'sources', 'blocks']);
  });
});

describe('the files for other programs', () => {
  const words = wordsIn('en');

  it('gives the whole report as JSON', () => {
    const json = JSON.parse(JSON.stringify(reportJson(reportData(), words)));
    expect(json).toMatchObject({ format: 'wizmoni-security-report', version: 1, language: 'en', project: 'Acme Shop', subject: 'scan', link: 'https://console.acme.test/p/acme-shop/security/scans/run-1', scan: { id: 'run-1', status: 'PARTIAL' } });
    expect(json.problems[0]).toMatchObject({ number: 1, severity: 'CRIT', when: 'now' });
    expect(json.problems.every((problem: { why: string; steps: string[] }) => problem.why && problem.steps.length)).toBe(true);
    expect(json.results).toHaveLength(reportData().results.length);
    expect(json.attacks).toHaveLength(2);
    expect(json.acceptedRisks[0]).toMatchObject({ check: 'security.redis.commands', by: 'Grace' });
    expect(json.testingGuide.total).toBe(json.testingGuide.tests.length);
    expect(reportJson(attackReport(), words)).not.toHaveProperty('problems');
  });

  it('gives SARIF whose results point at rules, places and the panel', () => {
    interface Told {
      ruleId: string;
      ruleIndex: number;
      kind: string;
      level: string;
      hostedViewerUri?: string;
      suppressions?: { status: string; justification?: string }[];
      locations: { physicalLocation: { artifactLocation: { uri: string } }; logicalLocations: { name: string }[] }[];
    }
    const sarif = JSON.parse(JSON.stringify(reportSarif(reportData(), words, '1.2.3')));
    const [run] = sarif.runs;
    const { rules } = run.tool.driver;
    const results = run.results as Told[];
    expect(sarif.version).toBe('2.1.0');
    expect(run.tool.driver).toMatchObject({ name: 'wizmoni', semanticVersion: '1.2.3' });
    expect(new Set(rules.map((rule: { id: string }) => rule.id)).size).toBe(rules.length);
    for (const result of results) {
      expect(rules[result.ruleIndex].id).toBe(result.ruleId);
      expect(result.level === 'none').toBe(result.kind !== 'fail');
      expect(result.hostedViewerUri).toBe('https://console.acme.test/p/acme-shop/security/scans/run-1');
      expect(result.locations[0].physicalLocation.artifactLocation.uri).not.toMatch(/\s/);
    }
    const accepted = results.find((result) => result.ruleId === 'security.redis.commands')!;
    expect(accepted.suppressions).toEqual([{ kind: 'external', status: 'accepted', justification: 'Only reachable inside the cluster.' }]);
    const headers = rules.find((rule: { id: string }) => rule.id === 'security.web.headers');
    expect(headers.help.markdown).toContain('```');
    expect(headers.properties.tags).toContain('security');
    expect(Number(headers.properties['security-severity'])).toBeGreaterThan(0);
  });
});

describe('a report as a file', () => {
  const words = wordsIn('en');
  const report = (format: (typeof REPORT_FORMATS)[number], data = reportData(), locale: Locale = 'en') => makeReport(data, format, look(locale));

  it('is named after the scan and its day, in every format', () => {
    for (const format of REPORT_FORMATS) {
      const file = report(format);
      expect(file.name, format).toBe(`Security report Daily security scan 2026-06-15.${format}`);
      expect(file.mediaType).toBe(REPORT_MEDIA[format]);
      expect(file.body.length).toBeGreaterThan(1_000);
    }
  });

  it('says the same in PDF, Word, web page and Markdown', () => {
    const lines = ['What to do', 'Orders API', 'Web shop', 'Acme Shop'];
    const pdf = report('pdf').body;
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    const texts = [pdfWords(pdf).join(' '), officeText(report('docx').body, 'docx'), report('html').body.toString('utf8'), report('md').body.toString('utf8')];
    for (const text of texts) for (const line of lines) expect(text).toContain(line);
    expect(pdfLinks(pdf)).toContain('https://console.acme.test/p/acme-shop/security/scans/run-1');
    expect(officeKind(report('docx').body)).toBe('docx');
    expect(report('html').body.toString('utf8')).not.toMatch(/<script/i);
  });

  it('writes a workbook and a table that programs can read again', () => {
    const sheets = workbookRows(report('xlsx').body);
    expect(sheets.map((sheet) => sheet.name)).toHaveLength(7);
    const results = sheets.find((sheet) => sheet.rows[0].includes(words.say('security.report.column.lines')))!;
    expect(results.rows.length).toBe(reportData().results.length + 1);
    const csv = report('csv').body.toString('utf8');
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('security.web.headers');
    expect(JSON.parse(report('json').body.toString('utf8')).title).toBe('Security report: Daily security scan');
    expect(JSON.parse(report('sarif').body.toString('utf8')).runs).toHaveLength(1);
  });

  it('is written in Turkish for a Turkish reader', () => {
    const file = report('md', reportData(), 'tr');
    expect(file.name).toBe('Güvenlik raporu Günlük güvenlik taraması 2026-06-15.md');
    expect(file.body.toString('utf8')).toContain('## ');
    expect(pdfWords(report('pdf', reportData(), 'tr').body).join(' ')).toContain('Güvenlik raporu: Günlük güvenlik taraması');
  });

  it('is offered in the formats that can hold it', () => {
    expect(reportFormatsFor('scan')).toEqual(REPORT_FORMATS);
    expect(reportFormatsFor('attack')).not.toContain('sarif');
    for (const format of reportFormatsFor('attack')) expect(report(format, attackReport()).body.length, format).toBeGreaterThan(200);
    expect(reportHref({ of: 'scan', id: 'run-1', projectId: 'p 1', format: 'pdf', timeZone: 'Europe/Istanbul' })).toBe('/api/security/report?of=scan&id=run-1&project=p+1&as=pdf&tz=Europe%2FIstanbul');
    expect(scanReportSchema.parse({})).toEqual({ formats: [], language: 'en', contents: 'all', attacks: true, links: false });
  });
});
