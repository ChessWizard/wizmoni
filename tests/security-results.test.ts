import { describe, expect, it } from 'vitest';
import type { Campaign } from '@/core/security/campaigns';
import { attackOutcome } from '@/core/security/campaigns';
import { EVIDENCE_LIMIT, evidenceLines, fitEvidence } from '@/core/security/evidence';
import type { EvidenceWords } from '@/core/security/evidence';
import { NO_SUBJECT, guideFor } from '@/core/security/guides';
import { raisedOutcome } from '@/core/security/raised';
import { IMPORT_RULE, OWN_RULE, isResultCheck, ownCheckKey, resultAbout, resultFixes, resultMessage, resultTitle, ruleOfResult } from '@/core/security/results';
import { planOf, stepKey } from '@/core/security/scans';
import { translateDynamic } from '@/shared/i18n/translate';
import { IMPORTED_RESULT, OWN_RESULT, failingResults, resultRow } from './helpers/security-report';
import { SAMPLE_CAMPAIGNS, SAMPLE_OUTCOMES } from './helpers/security-samples';

const LOCALES = ['en', 'tr'] as const;
const sayIn = (locale: (typeof LOCALES)[number]) => (key: string, params?: Record<string, string | number>) => translateDynamic(locale, key, params);
const wordsIn = (locale: (typeof LOCALES)[number]): EvidenceWords => ({ say: sayIn(locale), number: (value) => String(value), moment: (at) => new Date(at).toISOString() });
const say = sayIn('en');

describe('results another part of the panel raises', () => {
  const rule = (id: string, name: string, severity: 'CRIT' | 'WARN') => ({ id, rule: 'security.exposure', severity, params: { name: 'shop-db-1', rule: name, ports: '22', account: 'acme-shop', count: 1 } });

  it('lets the worst finding speak, counts the others and keeps each of them', () => {
    const outcome = raisedOutcome('security.exposure', [rule('f1', 'allow-ssh', 'WARN'), rule('f2', 'allow-all', 'CRIT')]);
    expect(outcome).toMatchObject({ state: 'fail', severity: 'CRIT', params: { rule: 'allow-all', account: 'acme-shop', more: 1 }, evidence: { findingIds: ['f2', 'f1'], rule: 'security.exposure' } });
    const row = resultRow({ check: outcome.key, state: 'fail', params: outcome.params, evidence: outcome.evidence, resourceName: 'Acme Shop' });
    const message = resultMessage(row, say);
    expect(message).toContain('allow-all');
    expect(message).toContain('More of these: 1.');
    expect(message).not.toMatch(/\{\w+\}/);
    const [line] = evidenceLines(row, wordsIn('en')).filter((item) => item.label === say('security.evidence.field.raised'));
    expect(line.values).toHaveLength(2);
    expect(line.values.join('\n')).toMatch(/allow-all[\s\S]*allow-ssh/);
  });

  it('says nothing about others when there is only one', () => {
    const outcome = raisedOutcome('security.exposure', [rule('f1', 'allow-ssh', 'WARN')]);
    expect(outcome.params).not.toHaveProperty('more');
    expect(outcome.evidence).not.toHaveProperty('raised');
  });

  it('writes the lines for every firewall rule that was found, not only for the worst', () => {
    const { params, evidence } = raisedOutcome('security.exposure', [rule('f1', 'allow-ssh', 'WARN'), rule('f2', 'allow-all', 'CRIT')]);
    const guide = guideFor('security.exposure', NO_SUBJECT, { params, evidence })!;
    const code = guide.change.map((item) => item.code).join('\n');
    expect(code).toContain('allow-ssh');
    expect(code).toContain('allow-all');
  });
});

describe('the texts of a result', () => {
  it('finds the rule that describes a result', () => {
    expect(ruleOfResult({ check: 'security.certificate', params: {}, evidence: { rule: 'cert.expiry' } })).toBe('cert.expiry');
    expect(ruleOfResult({ check: 'security.certificate', params: {}, evidence: { rule: 'server.down' } })).toBe('security.certificate');
    expect(ruleOfResult({ check: ownCheckKey('abc'), params: {}, evidence: {} })).toBe(OWN_RULE);
    expect(ruleOfResult({ check: 'import.zap.10098', params: {}, evidence: {} })).toBe(IMPORT_RULE);
    expect([ownCheckKey('abc'), 'import.zap.10098', 'security.web.headers'].every(isResultCheck)).toBe(true);
    expect(['security.nothing', 'own.a b', 'import.', 'constructor', `import.zap.${'x'.repeat(300)}`].some(isResultCheck)).toBe(false);
  });

  it.each(LOCALES)('leaves no place unfilled in any failing result (%s)', (locale) => {
    const own = sayIn(locale);
    const holes = [...failingResults(), OWN_RESULT, IMPORTED_RESULT].flatMap((row) => {
      const facts = { ...row, state: 'fail' as const };
      const texts = [resultTitle(facts, own), resultMessage(facts, own), resultAbout(facts, own), ...resultFixes(facts, own)];
      return texts.filter((text) => !text || /\{[a-zA-Z]+\}/.test(text) || /\brule\.|\bscan\.|\bsecurity\./.test(text.replace(/`[^`]*`/g, ''))).map((text) => `${row.check}: ${text}`);
    });
    expect(holes).toEqual([]);
  });

  it('takes the words of the team and of the other tool where they wrote some', () => {
    expect(resultTitle(OWN_RESULT, say)).toBe('The status page is not public');
    expect(resultAbout(OWN_RESULT, say)).toBe('The status page shows the names of our servers.');
    expect(resultFixes(OWN_RESULT, say)).toEqual(['Move it behind the sign-in.', 'Ask for it again without a session.']);
    expect(resultTitle(IMPORTED_RESULT, say)).toBe('Cross-Domain Misconfiguration');
    expect(resultFixes(IMPORTED_RESULT, say)).toEqual(['Name the sites that may read the answers.']);
    expect(resultFixes({ ...IMPORTED_RESULT, evidence: { ...IMPORTED_RESULT.evidence, fix: '' }, fixes: 3 }, say)).toHaveLength(3);
  });
});

describe('what a check noted down', () => {
  it.each(LOCALES)('is told in words for every check of the catalogue (%s)', (locale) => {
    const words = wordsIn(locale);
    const raw = SAMPLE_OUTCOMES.flatMap(({ key, evidence }) =>
      evidenceLines({ check: key, evidence }, words)
        .flatMap((line) => [line.label, ...line.values])
        .filter((text) => /\[object|undefined|\bnull\b|security\.evidence|\{[a-zA-Z]+\}/.test(text))
        .map((text) => `${key}: ${text}`),
    );
    expect(raw).toEqual([]);
  });

  it('gets shorter where it is too long and keeps its shape', () => {
    const small = { host: 'shop.acme.dev', places: ['a', 'b'] };
    expect(fitEvidence(small)).toBe(small);
    const large = { host: 'shop.acme.dev', port: 443, places: Array.from({ length: 4_000 }, (_, index) => ({ path: `/page/${index}`, note: 'x'.repeat(900) })) };
    const fitted = fitEvidence(large);
    expect(JSON.stringify(fitted).length).toBeLessThanOrEqual(EVIDENCE_LIMIT + 20);
    expect(fitted).toMatchObject({ host: 'shop.acme.dev', port: 443, cut: true });
    expect((fitted.places as { path: string; note: string }[])[0]).toEqual({ path: '/page/0', note: `${'x'.repeat(400)}…` });
    const lines = evidenceLines({ check: 'security.web.files', evidence: fitted }, wordsIn('en'));
    expect(lines.at(-1)?.values).toEqual([say('security.evidence.cut')]);
    expect(fitEvidence({ answer: { deep: Array.from({ length: 5_000 }, () => 'y'.repeat(20)) }, port: 1 })).toEqual({ port: 1, cut: true });
  });

  it('counts what does not fit on screen', () => {
    const lines = evidenceLines({ check: 'security.web.files', evidence: { names: Array.from({ length: 40 }, (_, index) => `file-${index}`) } }, wordsIn('en'), 5);
    expect(lines[0].values).toEqual(['file-0', 'file-1', 'file-2', 'file-3', 'file-4', '+35']);
  });
});

describe('attacks as the answer to a check', () => {
  const read = { lines: 1_200, partial: false, hours: 24 };
  const same = (change: Partial<Campaign>): Campaign => ({ ...SAMPLE_CAMPAIGNS[0], ...change });

  it('passes without a campaign of that kind and says how much was read', () => {
    expect(attackOutcome('security.attack.flood', [], read)).toMatchObject({ state: 'pass', evidence: read });
  });

  it('joins the campaigns of one kind with their addresses and paths', () => {
    const first = same({ severity: 'WARN', requests: 40, sources: [{ address: '192.0.2.1', requests: 40, agent: 'curl', firstAt: 1, lastAt: 2 }], routes: [{ method: 'GET', path: '/a', requests: 40, answered: 1 }], addresses: 1 });
    const second = same({ severity: 'CRIT', requests: 60, sources: [{ address: '192.0.2.2', requests: 60, agent: 'nikto', firstAt: 1, lastAt: 2 }], routes: [{ method: 'GET', path: '/b', requests: 60, answered: 0 }], addresses: 1 });
    const rule = SAMPLE_OUTCOMES.find((outcome) => outcome.key.startsWith('security.attack.') && outcome.evidence.type === first.type)!.key;
    const outcome = attackOutcome(rule, [first, second], read);
    expect(outcome).toMatchObject({ state: 'fail', severity: 'CRIT', params: { requests: 100, addresses: 2, count: 2, address: '192.0.2.2', route: '/b' } });
    expect((outcome.evidence.sources as { address: string }[]).map((source) => source.address).sort()).toEqual(['192.0.2.1', '192.0.2.2']);
    expect((outcome.evidence.routes as { path: string }[]).map((route) => route.path).sort()).toEqual(['/a', '/b']);
  });
});

describe('the plan of what to do', () => {
  const failing = (check: string, resourceId: string, severity: 'CRIT' | 'WARN' | 'INFO', change = {}) => resultRow({ check, state: 'fail', severity, resourceId, resourceName: resourceId, resourceKind: 'webapp', ...change }, resourceId.length);

  it('puts one kind of problem into one step with all its places, the worst first', () => {
    const plan = planOf([
      failing('security.web.headers', 'a', 'INFO'),
      failing('security.web.headers', 'bb', 'WARN'),
      failing('security.web.files', 'ccc', 'CRIT'),
      failing('security.certificate', 'a', 'WARN', { evidence: { rule: 'cert.weak' } }),
      failing('security.certificate', 'bb', 'CRIT', { evidence: { rule: 'cert.expiry' } }),
      failing('security.web.cookies', 'a', 'WARN', { accepted: true }),
      resultRow({ check: 'security.web.cors', state: 'pass' }),
    ]);
    expect(plan.map((step) => [stepKey(step), step.severity, step.term, step.targets.length])).toEqual([
      ['security.certificate|cert.expiry', 'CRIT', 'now', 1],
      ['security.web.files|security.web.files', 'CRIT', 'now', 1],
      ['security.web.headers|security.web.headers', 'WARN', 'week', 2],
      ['security.certificate|cert.weak', 'WARN', 'week', 1],
    ]);
  });
});
