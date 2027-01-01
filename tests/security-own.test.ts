import type { Server } from 'node:http';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Assertion } from '@/core/checks/model';
import { readCoded } from '@/core/format/coded';
import { compileDsl, goRegex } from '@/core/security/dsl';
import { readTemplate } from '@/core/security/nuclei';
import type { OwnCheckInput, OwnCheckKind } from '@/core/security/own-checks';
import { judge, ownCheckFits, ownCheckSchema, parseOwnSpec } from '@/core/security/own-checks';
import { isResultCheck, owaspOfResult, resultAbout, resultFixes, resultMessage, resultTitle } from '@/core/security/results';
import type { ResultFacts } from '@/core/security/results';
import { webappConfigSchema } from '@/core/resources/kinds';
import { ruleMeta } from '@/core/rules/catalog';
import { readScope } from '@/core/security/scans';
import type * as EngineModule from '@/services/security/engine';
import type * as OwnModule from '@/services/security/own-checks';
import type * as ScansModule from '@/services/security/scans';
import type { Locale } from '@/shared/i18n/config';
import { translateDynamic } from '@/shared/i18n/translate';
import { connect } from './helpers/api';

const TEMPLATE = `id: acme-debug-page
info:
  name: Acme debug page is open
  author: acme
  severity: high
  description: The debug page shows settings.
  remediation: Turn the debug page off.
  classification:
    cwe-id: CWE-489
http:
  - method: GET
    path:
      - "{{BaseURL}}/debug"
    matchers-condition: and
    matchers:
      - type: word
        words:
          - "Debug of {{Hostname}}"
      - type: status
        status:
          - 200
    extractors:
      - type: regex
        group: 1
        regex:
          - 'version ([0-9.]+)'
`;

const say = (key: string, params?: Record<string, string | number>) => translateDynamic('en', key, params, '');

describe('expressions of templates', () => {
  const variables = { body: 'Hello Acme 4.2.1', status_code: 200, all_headers: 'Server: acme/4.2', content_type: 'text/html', body_1: 'one', len_1: 3 };

  it.each([
    ['status_code == 200 && contains(body, "Acme")', true],
    ['!contains(tolower(body), "acme")', false],
    ['contains_all(body, "Hello", "Nope") || starts_with(body, "Hello")', true],
    ['len(body) > 10 && len(body) < 100', true],
    ["regex('acme/[0-9]+', all_headers)", true],
    ['compare_versions("4.2.1", ">= 4.0", "< 4.2.2")', true],
    ['compare_versions("4.2.1", "< 4.2")', false],
    ['(status_code != 200) || (body_1 == "one")', true],
    ['body =~ "Acme [0-9]"', true],
    ['missing_header == ""', true],
  ])('%s is %s', (source, expected) => {
    expect(compileDsl(source)(variables)).toBe(expected);
  });

  it.each(['md5(body) == "x"', 'contains(body', 'body ==', 'constructor("return 1")', 'a # b'])('refuses %s', (source) => {
    expect(() => compileDsl(source)(variables)).toThrow();
  });

  it('reads patterns written for Go', () => {
    expect(goRegex('(?i)acme')?.test('ACME')).toBe(true);
    expect(goRegex('(?P<name>a+)')?.exec('caa')?.groups?.name).toBe('aa');
    expect(goRegex('(?U)a+')).toBeNull();
    expect(goRegex('(')).toBeNull();
  });
});

describe('templates', () => {
  it('reads one that only asks and compares', () => {
    expect(readTemplate(TEMPLATE)).toMatchObject({ id: 'acme-debug-page', rating: 'high', severity: 'CRIT', cwe: ['489'], fix: 'Turn the debug page off.', chained: false });
  });

  it.each([
    [TEMPLATE.replace('method: GET', 'method: POST'), 'POST'],
    [TEMPLATE.replace('"{{BaseURL}}/debug"', '"https://{{interactsh-url}}/x"'), '{{interactsh-url}}'],
    [TEMPLATE.replace('http:', 'dns:'), 'dns'],
    [TEMPLATE.replace('    matchers-condition: and', '    payloads:\n      user: [a]\n    matchers-condition: and'), 'payloads'],
    [TEMPLATE.replace("- '200'", ''), null],
  ])('names what it cannot run', (source, what) => {
    const read = readTemplate(source);
    if (what === null) return expect('error' in read).toBe(false);
    expect('error' in read && readCoded(read.error)).toEqual({ key: 'security.own.error.unsupported', params: { what } });
  });

  it.each(['', 'a: b', '- 1\n- 2', `${TEMPLATE}\n---\n${TEMPLATE}`, 'id: x\ninfo: {name: y}'])('refuses what is no template', (source) => {
    expect(readTemplate(source)).toHaveProperty('error');
  });
});

describe('writing a check', () => {
  const status = { target: 'status', path: '', op: 'equals', value: '200' };

  it.each<[OwnCheckKind, unknown, string | null]>([
    ['http', { path: '/admin', conditions: [status] }, null],
    ['http', { path: 'https://other.test/', conditions: [status] }, 'security.own.error.path'],
    ['http', { path: '/', conditions: [] }, 'security.own.error.conditions'],
    ['http', { path: '/', method: 'POST', conditions: [status] }, 'security.own.error.spec'],
    ['http', { path: '/', conditions: [{ target: 'answers', path: '', op: 'equals', value: '1' }] }, 'check.error.target'],
    ['http', { path: '/', conditions: [status], headers: [{ name: 'X-A', value: 'a\r\nb: c' }] }, 'security.own.error.header'],
    ['template', { source: TEMPLATE }, null],
    ['template', { source: 'x' }, 'security.own.error.template'],
    ['sql', { statement: 'SELECT 1' }, null],
    ['config', { pattern: '(' }, 'security.own.error.pattern'],
    ['port', { port: 0 }, 'security.own.error.port'],
    ['dns', { name: 'acme.test', type: 'TXT', conditions: [{ target: 'count', path: '', op: 'above', value: '0' }] }, null],
  ])('%s %j → %s', (kind, spec, error) => {
    const read = parseOwnSpec(kind, spec);
    expect('error' in read ? read.error : null).toBe(error);
  });

  it('fits a check to the resources it can read', () => {
    expect(ownCheckFits({ kind: 'sql', resourceIds: [] }, { id: 'a', kind: 'postgres' })).toBe(true);
    expect(ownCheckFits({ kind: 'sql', resourceIds: [] }, { id: 'a', kind: 'redis' })).toBe(false);
    expect(ownCheckFits({ kind: 'http', resourceIds: ['b'] }, { id: 'a', kind: 'webapp' })).toBe(false);
    expect(ownCheckFits({ kind: 'dns', resourceIds: [] }, { id: 'a', kind: 'webapp' })).toBe(false);
  });

  it('judges all, any and none', () => {
    const conditions = [{ target: 'status', path: '', op: 'equals', value: '200,204' }, { target: 'body', path: '', op: 'contains', value: 'ok' }] as Parameters<typeof judge>[0];
    const read = (status: number, body: string) => (condition: (typeof conditions)[number]) => ({ found: true, value: condition.target === 'status' ? status : body });
    expect(judge(conditions, 'all', read(204, 'ok')).ok).toBe(true);
    expect(judge(conditions, 'all', read(204, 'no'))).toMatchObject({ ok: false, params: { problem: 'msg:security.own.unmet.contains', subject: 'msg:check.target.body', value: 'ok' } });
    expect(judge(conditions, 'any', read(500, 'ok')).ok).toBe(true);
    expect(judge(conditions, 'any', read(500, 'no'))).toMatchObject({ ok: false, params: { count: 2 } });
    expect(judge(conditions, 'none', read(500, 'no')).ok).toBe(true);
    expect(judge(conditions, 'none', read(500, 'ok'))).toMatchObject({ ok: false, params: { problem: 'msg:security.own.unmet.notContains', subject: 'msg:check.target.body' } });
  });

  it.each<[Assertion['op'], string, unknown, 'all' | 'none', string]>([
    ['equals', '401', 200, 'all', 'Status code should be 401, but it is 200.'],
    ['equals', '200', 200, 'none', 'Status code must not be 200.'],
    ['above', '400', 200, 'all', 'Status code should be above 400, but it is 200.'],
    ['above', '100', 200, 'none', 'Status code must not be above 100, but it is 200.'],
    ['below', '400', 200, 'none', 'Status code must not be below 400, but it is 200.'],
    ['matches', '^2', 200, 'none', 'Status code must not match ^2, but it does: 200.'],
    ['exists', '', 200, 'none', 'Status code must not be there, but it is: 200.'],
  ])('says in words that a condition is not met: %s %s', (op, value, seen, mode, words) => {
    const verdict = judge([{ target: 'status', path: '', op, value }], mode, () => ({ found: true, value: seen }));
    expect(verdict.ok ? '' : translateDynamic('en', 'rule.security.own.message', { ...verdict.params, resource: 'Shop', name: 'Rule 7' })).toBe(`Shop does not pass “Rule 7”. ${words}`);
  });

  it('says so when there was nothing to compare', () => {
    const condition = { target: 'header', path: 'x-frame-options', op: 'equals', value: 'DENY' } as const;
    const verdict = judge([condition], 'all', () => ({ found: false, value: undefined }));
    expect(verdict.evidence).toEqual({ conditions: [{ condition, holds: false, seen: null }] });
    const told = (locale: Locale) => (verdict.ok ? '' : translateDynamic(locale, 'rule.security.own.message', { ...verdict.params, resource: 'Shop', name: 'Rule 7' }));
    expect([told('en'), told('tr')]).toEqual(['Shop does not pass “Rule 7”. x-frame-options should be DENY, but it is missing.', 'Shop, “Rule 7” kontrolünden geçmedi. x-frame-options, DENY olmalıydı ama yok.']);
  });
});

describe('words of a result', () => {
  const row = (over: Partial<ResultFacts>): ResultFacts => ({ check: 'own.c1', rule: 'security.own', state: 'fail', params: { name: 'No public admin page', problem: 'msg:security.own.portOpen', subject: 'shop:9000', owasp: 'A05' }, evidence: {}, reason: null, resourceName: 'Shop', fixes: 2, ...over });

  it('uses what the team wrote, and our own words where nothing was written', () => {
    expect(resultTitle(row({}), say)).toBe('No public admin page');
    expect(resultMessage(row({}), say)).toBe('Shop does not pass “No public admin page”. shop:9000 is open, but it should be closed.');
    expect(resultFixes(row({ evidence: { fix: '1. Close the port.\n- Tell the team.' } }), say)).toEqual(['Close the port.', 'Tell the team.']);
    expect(resultFixes(row({}), say)).toHaveLength(2);
    expect(resultAbout(row({ evidence: { about: 'Our rule 7.' } }), say)).toBe('Our rule 7.');
    expect(owaspOfResult(row({}))).toBe('A05');
  });

  it('keeps the words of the catalogue for its own checks', () => {
    const own = row({ check: 'security.redis.no_password', rule: 'security.redis.no_password', params: {}, evidence: { about: 'x', fix: 'y' }, fixes: 2 });
    expect(resultTitle(own, say)).toBe(say('rule.security.redis.no_password.title'));
    expect(resultAbout(own, say)).toBe(say('rule.security.redis.no_password.about'));
    expect(resultFixes(own, say)).toEqual([1, 2].map((step) => say(`rule.security.redis.no_password.fix.${step}`, { resource: 'Shop' })));
    expect(ruleMeta('security.own')).toEqual({ category: 'security', fixes: 2 });
  });

  it('knows which results exist', () => {
    expect(['security.redis.no_password', 'own.c1', 'import.zap.10038', 'import.sarif.semgrep.a/b'].map(isResultCheck)).toEqual([true, true, true, true]);
    expect(['security.unknown', 'own.', 'import.zap', 'import.zap.a b', 'x'].map(isResultCheck)).toEqual([false, false, false, false, false]);
  });
});

describe('scanning with own checks', () => {
  let prisma: PrismaClient;
  let own: typeof OwnModule;
  let engine: typeof EngineModule;
  let scans: typeof ScansModule;
  let site: Server;
  let url = '';
  let open = true;
  const asked: { url: string; agent: string; key: string }[] = [];

  beforeAll(async () => {
    prisma = await connect();
    own = await import('@/services/security/own-checks');
    engine = await import('@/services/security/engine');
    scans = await import('@/services/security/scans');
    site = createServer((request, response) => {
      asked.push({ url: request.url ?? '', agent: String(request.headers['user-agent']), key: String(request.headers['x-key'] ?? '') });
      if (request.url === '/debug' && open) return void response.writeHead(200, { 'content-type': 'text/html' }).end(`Debug of ${request.headers.host} version 4.2`);
      if (request.url === '/away') return void response.writeHead(302, { location: 'http://elsewhere.acme.test/' }).end();
      response.writeHead(request.url === '/' ? 200 : 404, { 'content-type': 'text/html' }).end('<!doctype html><title>Shop</title>');
    });
    await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
  });

  afterAll(() => {
    site.close();
  });

  async function project(): Promise<{ id: string; shop: string }> {
    const { id } = await prisma.project.create({ data: { slug: `own-${asked.length}-${Math.random().toString(36).slice(2, 8)}`, name: 'Acme' } });
    const shop = await prisma.resource.create({ data: { projectId: id, name: 'Shop', kind: 'webapp', config: webappConfigSchema.parse({ url }) } });
    return { id, shop: shop.id };
  }

  const input = (over: Partial<OwnCheckInput> & Pick<OwnCheckInput, 'kind' | 'spec'>): OwnCheckInput => ownCheckSchema.parse({ name: 'Debug page is closed', about: 'Our rule 7.', severity: 'CRIT', area: 'web', owasp: 'A02', ...over });

  async function scan(projectId: string, over: Parameters<typeof readScope>[0] = {}) {
    const { runId } = await engine.startScan({ projectId, name: 'try', scope: readScope({ areas: ['web'], depth: 'quick', off: [], ...(over as object) }), trigger: 'manual' });
    await engine.scanSettled(projectId);
    return (await scans.scanRunDetail(projectId, runId))!;
  }

  it('opens a finding, answers it, and takes it back with the check', async () => {
    const { id, shop } = await project();
    const check = await own.saveOwnCheck(id, null, input({ kind: 'template', spec: { source: TEMPLATE } }), 'wizard');
    const key = `own.${check.id}`;
    open = true;
    const first = await scan(id);
    const row = first.results.find((item) => item.check === key);
    expect(row).toMatchObject({ state: 'fail', severity: 'CRIT', resourceId: shop, area: 'web', rule: 'security.own', params: { name: 'Debug page is closed', template: 'acme-debug-page', seen: '4.2' } });
    const finding = await prisma.finding.findFirst({ where: { projectId: id, ruleKey: 'security.own' } });
    expect(finding).toMatchObject({ status: 'OPEN', subject: key, scopeKey: `scan:${shop}:${key}` });
    const posture = await scans.securityPosture(id);
    expect(posture.plan.find((step) => step.check === key)).toMatchObject({ severity: 'CRIT', term: 'now', owasp: 'A02', targets: [{ findingId: finding?.id, resourceName: 'Shop' }] });
    expect(posture.posture.owasp.find((item) => item.risk === 'A02')?.failed).toBeGreaterThan(0);

    expect(await scans.acceptRisk(id, { resourceId: shop, check: key, until: null, note: 'only in the test' }, 'wizard')).toEqual({ check: key, resource: 'Shop' });
    expect((await prisma.finding.findFirst({ where: { id: finding?.id } }))?.status).toBe('RESOLVED');
    expect(await scans.withdrawRisk(id, { resourceId: shop, check: key })).toBe(true);

    await scan(id);
    expect(await prisma.finding.count({ where: { projectId: id, ruleKey: 'security.own', status: 'OPEN' } })).toBe(1);
    open = false;
    const closed = await scan(id);
    expect(closed.results.find((item) => item.check === key)?.state).toBe('pass');
    expect(await prisma.finding.count({ where: { projectId: id, ruleKey: 'security.own', status: 'OPEN' } })).toBe(0);

    open = true;
    await scan(id);
    expect((await own.listOwnChecks(id))[0].last).toMatchObject({ failed: 1, passed: 0 });
    expect(await own.deleteOwnCheck(id, check.id)).toEqual({ name: 'Debug page is closed' });
    expect(await prisma.finding.count({ where: { projectId: id, ruleKey: 'security.own', status: 'OPEN' } })).toBe(0);
    expect((await scans.latestResults(id)).some((item) => item.check === key)).toBe(false);
  });

  it('leaves out a check that is off, outside the areas, or switched off in the plan', async () => {
    const { id } = await project();
    const check = await own.saveOwnCheck(id, null, input({ kind: 'http', spec: { path: '/', conditions: [{ target: 'status', path: '', op: 'equals', value: '200' }] } }), 'wizard');
    const seen = async (over: object) => (await scan(id, over)).results.some((item) => item.check === `own.${check.id}`);
    expect(await seen({})).toBe(true);
    expect(await seen({ areas: ['access'] })).toBe(false);
    expect(await seen({ off: [`own.${check.id}`] })).toBe(false);
    await own.setOwnCheckEnabled(id, check.id, false);
    expect(await seen({})).toBe(false);
  });

  it('keeps secrets encrypted and sends them only to the resource', async () => {
    const { id } = await project();
    const spec = { path: '/', headers: [{ name: 'X-Key', value: '{{secret.KEY}}' }], conditions: [{ target: 'status', path: '', op: 'equals', value: '200' }] };
    await expect(own.saveOwnCheck(id, null, input({ kind: 'http', spec }), 'wizard')).rejects.toThrow('check.error.secretMissing');
    const saved = await own.saveOwnCheck(id, null, input({ kind: 'http', spec, secrets: [{ name: 'KEY', value: 'open-sesame' }] }), 'wizard');
    expect(saved.secret).not.toContain('open-sesame');
    const [row] = await own.listOwnChecks(id);
    expect(JSON.stringify(row)).not.toContain('open-sesame');
    expect(row.secretNames).toEqual(['KEY']);
    await own.saveOwnCheck(id, saved.id, input({ kind: 'http', spec, secrets: [{ name: 'KEY', value: '' }] }), 'wizard');
    asked.length = 0;
    expect((await own.tryOwnCheck(id, saved.id, input({ kind: 'http', spec, secrets: [{ name: 'KEY', value: '' }] }))).map((item) => item.outcome.state)).toEqual(['pass']);
    expect(asked.at(-1)).toMatchObject({ key: 'open-sesame', agent: 'wizmoni-security-check/trial' });
  });

  it('tries every kind that needs no server of its own', async () => {
    const { id } = await project();
    const port = Number(new URL(url).port);
    const states = async (kind: OwnCheckKind, spec: unknown) => (await own.tryOwnCheck(id, null, input({ kind, spec }))).map((item) => [item.outcome.state, item.outcome.reason ?? item.outcome.params.problem ?? null]);
    expect(await states('port', { port, expect: 'closed' })).toEqual([['fail', 'msg:security.own.portOpen']]);
    expect(await states('port', { port, expect: 'open' })).toEqual([['pass', null]]);
    expect(await states('container', { path: 'HostConfig.Privileged', op: 'equals', value: 'false' })).toEqual([['skip', 'noHost']]);
    expect(await states('http', { path: '/away', follow: true, conditions: [{ target: 'header', path: 'location', op: 'contains', value: 'elsewhere' }] })).toEqual([['pass', null]]);
    expect(await states('http', { path: '/none', conditions: [{ target: 'status', path: '', op: 'equals', value: '200' }] })).toEqual([['fail', 'msg:security.own.unmet.equals']]);
    await expect(own.tryOwnCheck(id, null, input({ kind: 'sql', spec: { statement: 'SELECT 1' } }))).rejects.toThrow('security.own.error.nowhere');
  });
});
