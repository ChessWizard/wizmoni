import type { DocumentBlock, DocumentFact, DocumentTone } from '../../documents/model';
import { bullets, codeBlock, heading, paragraph, tableBlock } from '../../documents/model';
import type { Inline, ListItem } from '../../markdown/parse';
import { ruleMeta } from '../../rules/catalog';
import type { Severity } from '../../rules/types';
import type { EvidenceLine } from '../evidence';
import type { GuideCode, GuideLink } from '../guides';
import { placeName } from '../guides';
import { GUIDE_URL, referenceText } from '../references';
import { resultMessage, resultTitle } from '../results';
import { postureOf, scanNameParam } from '../scans';
import type { CoverageGroup } from './coverage';
import { coverageCounts, testingCoverage } from './coverage';
import type { ReportAttack, ReportBlock, ReportData, ReportWords } from './model';
import type { ReportFix, ReportProblem } from './problems';
import { attackAdvice, attackRule, reportProblems } from './problems';

export interface ReportDocument {
  title: string;
  subtitle: string;
  facts: DocumentFact[];
  blocks: DocumentBlock[];
}

export const SEVERITY_TONE: Record<Severity, DocumentTone> = { CRIT: 'crit', WARN: 'warn', INFO: 'info' };
const PLACES_SHOWN = 12;
const FIXES_SHOWN = 8;
const VALUES_SHOWN = 12;
const SHORT_LINE = 90;
const WAYS_SHOWN = 2;
const SOURCES_SHOWN = 10;
const ATTACKS_DETAILED = 10;
const NEVER_ASKED: ReadonlySet<string> = new Set(['clusterBackup', 'imageDecides', 'noTls', 'notApplicable', 'notHtml', 'platform', 'proxy', 'sharedPlatform', 'unknownProduct']);

const text = (value: string): Inline => ({ kind: 'text', text: value });
const strong = (value: string): Inline => ({ kind: 'strong', children: [text(value)] });
const line = (...children: Inline[]): DocumentBlock => ({ kind: 'paragraph', children });
const linkTo = (link: GuideLink): Inline => ({ kind: 'link', href: link.url, children: [text(link.name)] });
const spaced = (items: readonly Inline[]): Inline[] => items.flatMap((item, index) => (index ? [text(' · '), item] : [item]));

export function namesText(names: readonly string[], words: Pick<ReportWords, 'number'>, shown = 4): string {
  const unique = [...new Set(names)];
  return unique.slice(0, shown).join(', ') + (unique.length > shown ? ` +${words.number(unique.length - shown)}` : '');
}

export function reportTitle(data: ReportData, words: Pick<ReportWords, 'say'>): string {
  const attack = data.subject === 'attack' ? data.attacks?.[0] : undefined;
  return words.say(`security.report.title.${data.subject}`, { project: data.project, name: attack ? `msg:attack.type.${attack.type}` : scanNameParam(data.name), resource: attack?.resourceName ?? '' });
}

class Writer {
  constructor(
    private readonly data: ReportData,
    private readonly words: ReportWords,
  ) {}

  private say(key: string, params?: Record<string, string | number>): string {
    return this.words.say(`security.report.${key}`, params);
  }

  private nameOf(name: string, resourceId: string | null): string {
    return resourceId === null ? this.words.say('security.result.project') : name;
  }

  title(): string {
    return reportTitle(this.data, this.words);
  }

  facts(): DocumentFact[] {
    const { data, words } = this;
    const { run } = data;
    const say = words.say;
    const out: DocumentFact[] = [{ label: say('documents.fact.project'), value: data.project }];
    const zone: DocumentFact[] = data.timeZone ? [{ label: this.say('fact.timeZone'), value: data.timeZone }] : [];
    if (run) {
      out.push({ label: say('documents.fact.started'), value: words.moment(run.startedAt) });
      if (run.finishedAt !== null && !run.source) out.push({ label: say('documents.fact.duration'), value: words.duration(run.finishedAt - run.startedAt) });
      out.push({ label: say('documents.fact.status'), value: say(`scan.status.${run.status}`), tone: run.status === 'SUCCEEDED' ? 'ok' : 'warn' });
      if (run.source) out.push({ label: this.say('fact.tool'), value: [run.source.name, run.source.version].filter(Boolean).join(' ') }, { label: this.say('fact.file'), value: run.source.file });
      else out.push({ label: this.say('fact.depth'), value: say(`scan.depth.${run.depth}`) }, { label: this.say('fact.scope'), value: this.say('fact.scopeValue', { resources: run.resources, checks: run.checks }) });
      out.push({ label: this.say('fact.by'), value: [say(`scan.trigger.${run.trigger}`), run.by].filter(Boolean).join(', ') });
    } else if (data.subject !== 'attack' && data.results.length) {
      out.push({ label: this.say('fact.checkedAt'), value: words.moment(Math.max(...data.results.map((row) => row.at))) }, { label: this.say('fact.checks'), value: words.number(data.results.length) });
    }
    return [...out, ...zone];
  }

  private evidence(lines: readonly EvidenceLine[]): DocumentBlock[] {
    if (!lines.length) return [];
    const items = lines.map(({ label, values }): ListItem => {
      const shown = values.length > VALUES_SHOWN ? [...values.slice(0, VALUES_SHOWN), `+${this.words.number(values.length - VALUES_SHOWN)}`] : values;
      const short = shown.join('; ');
      const blocks = shown.length === 1 || short.length <= SHORT_LINE ? [paragraph(label ? `${label}: ${short}` : short)] : [paragraph(`${label}:`), bullets(shown)];
      return { checked: null, blocks };
    });
    return [{ kind: 'list', ordered: false, start: 1, loose: false, items }];
  }

  private codes(codes: readonly GuideCode[]): DocumentBlock[] {
    const used = new Map<string, Set<string>>();
    const left: string[] = [];
    const out: DocumentBlock[] = [];
    for (const item of codes) {
      const place = placeName(item, this.words.say);
      if (item.choice) {
        const ways = used.get(item.choice) ?? new Set<string>();
        used.set(item.choice, ways);
        if (!ways.has(place) && ways.size >= WAYS_SHOWN) {
          if (!left.includes(place)) left.push(place);
          continue;
        }
        if (!ways.has(place) && ways.size) out.push(paragraph(this.say('instead')));
        ways.add(place);
      }
      out.push(line({ kind: 'em', children: [text(place)] }), codeBlock(item.code, item.lang));
    }
    if (left.length) out.push(paragraph(this.say('otherWays', { names: left.join(', ') })));
    return out;
  }

  private fix(fix: ReportFix, only: boolean): DocumentBlock[] {
    const { guide } = fix;
    const { say } = this.words;
    if (!guide.change.length && !guide.verify.length) return [];
    const cares = guide.care.filter((care) => care !== 'nothing');
    return [
      ...(guide.change.length ? [line(strong(only ? this.say('lines') : this.say('linesFor', { names: namesText(fix.names, this.words, 6) })))] : []),
      ...(cares.length ? [{ kind: 'quote', tone: 'warning', blocks: [{ kind: 'paragraph', children: [text(cares.map((care) => say(`security.guide.care.${care}`)).join(' '))] }] } satisfies DocumentBlock] : []),
      ...this.codes(guide.change),
      ...(guide.apply.length ? [line(strong(say('security.guide.apply'))), ...this.codes(guide.apply)] : []),
      ...(guide.verify.length ? [line(strong(only ? say('security.guide.verify') : this.say('verifyFor', { names: namesText(fix.names, this.words, 6) }))), ...this.codes(guide.verify)] : []),
    ];
  }

  private steps(steps: readonly string[]): DocumentBlock[] {
    return steps.length ? [line(strong(this.say('steps'))), bullets(steps, true)] : [];
  }

  private why(about: string): DocumentBlock[] {
    return about ? [line(strong(this.words.say('security.guide.why'))), paragraph(about)] : [];
  }

  problem(problem: ReportProblem): DocumentBlock[] {
    const { say } = this.words;
    const shown = problem.places.slice(0, PLACES_SHOWN);
    const rest = problem.places.slice(PLACES_SHOWN);
    const kinds = problem.references.map((reference): Inline => ({ kind: 'link', href: reference.url, children: [text(referenceText(reference))] }));
    return [
      heading(3, `${problem.number}. ${problem.title}`),
      {
        kind: 'panel',
        tone: SEVERITY_TONE[problem.severity],
        tag: `${say(`severity.${problem.severity}`)} · ${say(`scan.term.${problem.term}`)}`,
        title: namesText(problem.places.map((place) => this.nameOf(place.name, place.target.resourceId)), this.words),
        blocks: [...shown.flatMap((place) => [paragraph(place.message), ...this.evidence(place.evidence)]), ...(rest.length ? [paragraph(this.say('alsoIn', { names: namesText(rest.map((place) => place.name), this.words, 40) }))] : [])],
      },
      ...this.why(problem.about),
      ...this.steps(problem.steps),
      ...problem.fixes.slice(0, FIXES_SHOWN).flatMap((fix) => this.fix(fix, problem.fixes.length === 1)),
      ...(problem.fixes.length > FIXES_SHOWN ? [paragraph(this.say('moreLines', { names: namesText(problem.fixes.slice(FIXES_SHOWN).flatMap((fix) => fix.names), this.words, 40) }))] : []),
      ...(problem.links.length ? [line(strong(`${say('security.guide.links')}:`), text(' '), ...spaced(problem.links.map(linkTo)))] : []),
      ...(kinds.length || problem.owasp ? [line(strong(`${this.say('standards')}:`), text(' '), ...spaced([...(problem.owasp ? [text(`OWASP ${problem.owasp}:2025 ${say(`scan.owasp.${problem.owasp}`)}`)] : []), ...kinds]))] : []),
    ];
  }

  private verdict(posture: ReturnType<typeof postureOf>): string {
    const { run, attacks, results } = this.data;
    const said = !results.length ? 'nothing' : posture.crit ? 'crit' : posture.warn ? 'warn' : posture.info ? 'info' : posture.passed ? 'none' : 'unknown';
    return [
      this.say(`verdict.${said}`, { count: posture.crit || posture.warn || posture.info, total: posture.failed }),
      ...(run && (run.opened || run.resolved) ? [this.say('verdict.change', { opened: run.opened, resolved: run.resolved })] : []),
      ...(posture.unread ? [this.say('verdict.unread', { count: posture.unread })] : []),
      ...(attacks?.length ? [this.say('verdict.attacks', { count: attacks.length })] : []),
    ].join(' ');
  }

  private summary(problems: readonly ReportProblem[]): DocumentBlock[] {
    const { data, words } = this;
    const posture = postureOf(data.results.map((row) => ({ ...row, state: row.accepted ? ('pass' as const) : row.state })));
    const counted = posture.passed + posture.failed;
    const cards: DocumentFact[] = [
      { label: words.say('severity.CRIT'), value: words.number(posture.crit), tone: posture.crit ? 'crit' : 'plain' },
      { label: words.say('severity.WARN'), value: words.number(posture.warn), tone: posture.warn ? 'warn' : 'plain' },
      { label: words.say('severity.INFO'), value: words.number(posture.info), tone: posture.info ? 'info' : 'plain' },
      { label: words.say('scan.state.pass'), value: words.number(posture.passed), tone: posture.passed ? 'ok' : 'plain' },
      { label: words.say('scan.state.error'), value: words.number(posture.unread), tone: posture.unread ? 'warn' : 'plain' },
    ];
    return [
      heading(2, this.say('summary')),
      { kind: 'cards', items: cards },
      ...(posture.share !== null ? [{ kind: 'meter', label: this.say('passedShare'), value: `${words.percent(posture.share)} (${words.number(posture.passed)}/${words.number(counted)})`, share: posture.share, tone: posture.crit ? 'crit' : posture.failed ? 'warn' : 'ok' } satisfies DocumentBlock] : []),
      paragraph(this.verdict(posture)),
      ...(data.run?.error ? [paragraph(words.say(data.run.error) || data.run.error)] : []),
      ...this.plan(problems),
    ];
  }

  private plan(problems: readonly ReportProblem[]): DocumentBlock[] {
    if (!problems.length) return [];
    const { say } = this.words;
    return [
      heading(2, say('security.plan.title')),
      tableBlock(
        ['#', this.say('col.problem'), say('documents.fact.severity'), this.say('col.when'), this.say('col.where'), 'OWASP'],
        problems.map((problem) => [String(problem.number), problem.title, say(`severity.${problem.severity}`), say(`scan.term.${problem.term}`), namesText(problem.places.map((place) => this.nameOf(place.name, place.target.resourceId)), this.words), problem.owasp ?? '—']),
        ['right'],
      ),
    ];
  }

  attack(attack: ReportAttack, level: number): DocumentBlock[] {
    const { words, data } = this;
    const { say } = words;
    const advice = attackAdvice(attack, ruleMeta(attackRule(attack))?.fixes ?? 0, attack.resourceId ? data.subjects[attack.resourceId] : undefined, words);
    const sources = attack.sources.slice(0, SOURCES_SHOWN);
    return [
      ...(level ? [heading(level, `${say(`attack.type.${attack.type}`)}: ${attack.resourceName}`)] : []),
      {
        kind: 'panel',
        tone: SEVERITY_TONE[attack.severity],
        tag: `${say(`severity.${attack.severity}`)} · ${say(`attack.status.${attack.status}`)}`,
        title: say(`attack.stage.${attack.stage}`),
        blocks: [
          paragraph(advice.message),
          bullets([
            `${this.say('attack.from')}: ${words.moment(attack.startedAt)}`,
            `${say('attack.col.seen')}: ${words.moment(attack.lastSeenAt)}`,
            `${say('attack.col.requests')}: ${words.number(attack.requests)} (${this.say('attack.peak', { count: attack.peakPerMinute })})`,
            `${this.say('attack.answers')}: ${(['ok', 'redirect', 'refused', 'failed'] as const).map((key) => `${say(`attack.answer.${key}`)} ${words.number(attack.answers[key])}`).join(', ')}`,
          ]),
          ...(attack.partial ? [paragraph(say('security.evidence.field.partial'))] : []),
        ],
      },
      line(strong(say('attack.sources'))),
      tableBlock([say('attack.col.address'), say('attack.col.requests'), say('attack.col.agent'), say('attack.col.seen')], sources.map((source) => [source.address, words.number(source.requests), source.agent || '—', words.moment(source.lastAt)]), [null, 'right']),
      ...(attack.addresses > sources.length ? [paragraph(this.say('attack.more', { count: attack.addresses - sources.length }))] : []),
      line(strong(say('attack.routes'))),
      tableBlock([say('attack.col.route'), say('attack.col.requests'), say('attack.col.answered')], attack.routes.slice(0, SOURCES_SHOWN).map((route) => [`${route.method} ${route.path}`, words.number(route.requests), words.number(route.answered)]), [null, 'right', 'right']),
      ...this.why(advice.about),
      ...this.steps(advice.steps),
      ...(advice.guide ? this.fix({ names: [attack.resourceName], guide: advice.guide }, true) : []),
      ...(advice.guide?.links.length ? [line(strong(`${say('security.guide.links')}:`), text(' '), ...spaced(advice.guide.links.map(linkTo)))] : []),
    ];
  }

  private attacks(): DocumentBlock[] {
    const { attacks, attacksSince } = this.data;
    if (!attacks) return [];
    const from = attacksSince === null ? '' : this.words.moment(attacksSince);
    return [
      heading(2, this.say('attacks')),
      ...(from ? [paragraph(this.say(attacks.length ? 'attacksFrom' : 'attacksNone', { from, count: attacks.length }))] : []),
      ...attacks.slice(0, ATTACKS_DETAILED).flatMap((attack) => this.attack(attack, 3)),
      ...this.moreAttacks(attacks.slice(ATTACKS_DETAILED)),
    ];
  }

  private moreAttacks(attacks: readonly ReportAttack[]): DocumentBlock[] {
    if (!attacks.length) return [];
    const { say, number, moment } = this.words;
    return [
      heading(3, this.say('attacksMore')),
      tableBlock(
        [say('attack.col.what'), say('attack.col.resource'), say('attack.col.stage'), say('attack.col.address'), say('attack.col.requests'), say('attack.col.seen')],
        attacks.map((attack) => [say(`attack.type.${attack.type}`), attack.resourceName, say(`attack.stage.${attack.stage}`), attack.sources[0]?.address ?? '—', number(attack.requests), moment(attack.lastSeenAt)]),
        [null, null, null, null, 'right'],
      ),
    ];
  }

  private blocks(): DocumentBlock[] {
    const { blocks } = this.data;
    if (!blocks.length) return [];
    const { say } = this.words;
    const until = (block: ReportBlock) => (block.expiresAt === null ? this.say('noEnd') : this.words.moment(block.expiresAt));
    return [
      heading(2, this.say('blocks')),
      tableBlock(
        [say('security.block.col.address'), say('security.block.col.where'), say('security.block.col.status'), say('security.block.col.until'), this.say('col.reason')],
        blocks.map((block) => [block.address, [say(`security.block.method.${block.method}`) || block.method, block.place].filter(Boolean).join(': '), say(`security.block.status.${block.standing}`) || block.status, until(block), [block.reason, block.error ? say(block.error) || block.error : ''].filter(Boolean).join(' — ') || '—']),
      ),
    ];
  }

  private groups(): DocumentBlock[] {
    const { say, number } = this.words;
    const posture = postureOf(this.data.results.map((row) => ({ ...row, state: row.accepted ? ('pass' as const) : row.state })));
    if (!posture.areas.length) return [];
    const head = [this.say('col.failed'), this.say('col.passed')];
    const align = [null, 'right', 'right'] as const;
    return [
      heading(2, this.say('groups')),
      tableBlock([this.say('col.area'), ...head], posture.areas.map((item) => [say(`scan.area.${item.area}`), number(item.failed), number(item.passed)]), align),
      tableBlock(['OWASP Top 10 2025', ...head], posture.owasp.map((item) => [`${item.risk} ${say(`scan.owasp.${item.risk}`)}`, number(item.failed), number(item.passed)]), align),
    ];
  }

  private unread(): DocumentBlock[] {
    const { data, words } = this;
    const rows = data.results.filter((row) => row.state === 'error' || (row.state === 'skip' && !NEVER_ASKED.has(row.reason ?? '')));
    if (!rows.length) return [];
    const groups = new Map<string, { where: string; reason: string; checks: string[] }>();
    for (const row of rows) {
      const reason = resultMessage(row, words.say) || words.say(`scan.state.${row.state}`);
      const where = this.nameOf(row.resourceName, row.resourceId);
      const group = groups.get(`${where}|${reason}`) ?? { where, reason, checks: [] };
      group.checks.push(resultTitle(row, words.say));
      groups.set(`${where}|${reason}`, group);
    }
    return [heading(2, this.say('unread')), paragraph(this.say('unreadBody')), tableBlock([this.say('col.where'), this.say('col.reason'), this.say('col.checks')], [...groups.values()].map((group) => [group.where, group.reason, namesText(group.checks, words, 12)]))];
  }

  private risks(): DocumentBlock[] {
    const { risks } = this.data;
    if (!risks.length) return [];
    const { say, moment } = this.words;
    return [
      heading(2, this.say('risks')),
      tableBlock(
        [this.say('col.problem'), this.say('col.where'), say('documents.fact.severity'), this.say('col.reason'), this.say('col.accepted'), say('security.block.col.until')],
        risks.map((risk) => [risk.title, risk.resourceName, say(`severity.${risk.severity}`), risk.note || '—', `${risk.by}, ${moment(risk.at)}`, risk.until === null ? this.say('noEnd') : moment(risk.until)]),
      ),
    ];
  }

  private passed(): DocumentBlock[] {
    if (this.data.contents !== 'all') return [];
    const { say } = this.words;
    const rows = new Map<string, { where: string; area: string; checks: string[] }>();
    for (const row of this.data.results) {
      if (row.state !== 'pass') continue;
      const where = this.nameOf(row.resourceName, row.resourceId);
      const group = rows.get(`${where}|${row.area}`) ?? { where, area: row.area, checks: [] };
      group.checks.push(resultTitle(row, say));
      rows.set(`${where}|${row.area}`, group);
    }
    if (!rows.size) return [];
    return [heading(2, this.say('passed')), tableBlock([this.say('col.where'), this.say('col.area'), this.say('col.checks')], [...rows.values()].map((row) => [row.where, say(`scan.area.${row.area}`), [...new Set(row.checks)].join('; ')]))];
  }

  private coverage(groups: readonly CoverageGroup[]): DocumentBlock[] {
    const { number } = this.words;
    const counts = coverageCounts(groups);
    const open = groups.flatMap((group) => {
      const tests = group.tests.filter((test) => test.state === 'person');
      return tests.length ? [`${group.name}: ${tests.map((test) => test.name).join(', ')}`] : [];
    });
    return [
      heading(2, this.say('coverage')),
      { kind: 'paragraph', children: [text(`${this.say('coverageBody', { total: counts.total, covered: counts.total - counts.person })} `), { kind: 'link', href: GUIDE_URL, children: [text('OWASP WSTG')] }] },
      tableBlock(
        [this.say('col.tests'), ...(['failed', 'passed', 'open', 'person'] as const).map((state) => this.say(`coverage.${state}`))],
        groups.map((group) => {
          const own = coverageCounts([group]);
          return [group.name, number(own.failed), number(own.passed), number(own.open + own.unread), number(own.person)];
        }),
        [null, 'right', 'right', 'right', 'right'],
      ),
      paragraph(this.say('limits')),
      paragraph(this.say('person')),
      bullets(open),
    ];
  }

  document(): ReportDocument {
    const { data } = this;
    const head = { title: this.title(), subtitle: this.words.moment(data.at), facts: this.facts() };
    const open: DocumentBlock[] = data.link ? [line(linkTo({ name: this.say('open'), url: data.link }))] : [];
    if (data.subject === 'attack') return { ...head, blocks: [...open, ...(data.attacks ?? []).flatMap((attack) => this.attack(attack, 0)), ...this.blocks()] };
    const problems = reportProblems(data.results, data.subjects, this.words);
    return {
      ...head,
      blocks: [
        ...open,
        ...this.summary(problems),
        ...(problems.length ? [heading(2, this.say('problems')), ...problems.flatMap((problem) => this.problem(problem))] : []),
        ...this.attacks(),
        ...this.blocks(),
        ...this.groups(),
        ...this.unread(),
        ...this.risks(),
        ...this.passed(),
        ...(data.run?.source ? [] : this.coverage(testingCoverage(data.results))),
      ],
    };
  }
}

/** The report as a document: what is wrong, what to do about it line by line, the attacks, and what was and was not looked at. */
export function reportDocument(data: ReportData, words: ReportWords): ReportDocument {
  return new Writer(data, words).document();
}

/** One problem on its own, as it stands in the document. */
export function problemBlocks(problem: ReportProblem, data: ReportData, words: ReportWords): DocumentBlock[] {
  return new Writer(data, words).problem(problem);
}
