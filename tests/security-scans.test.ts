import { describe, expect, it } from 'vitest';
import { wholeScale } from '@/core/format/scale';
import { ARMOR_ADDRESSES_MAX, SNIPPETS, blockRefusal, blockSnippets, blockingReady, blockingSchema, cidrText, firewallName, readTarget } from '@/core/security/blocks';
import type { AttackReading } from '@/core/security/attacks';
import { CAMPAIGN_QUIET_MS, campaignHits, continueCampaign, isOver, mergeRoutes, mergeSources, startCampaign } from '@/core/security/campaigns';
import type { Campaign } from '@/core/security/campaigns';
import { SECURITY_CHECKS, areaOfRule, chosenChecks, failed, owaspOfRule, unreadable, worstOf } from '@/core/security/checks';
import { actionPlan, plannedChecks, postureOf, readNotify, readScope, resultKey, scanProfileSchema } from '@/core/security/scans';
import type { PlanInput, ResultFact, ScanResource } from '@/core/security/scans';
import { readSecuritySettings, securitySettingsInputSchema, watchSchema } from '@/core/security/settings';
import { scanCsv, scanMarkdown } from '@/features/security/export';
import type { ResultWords } from '@/features/security/export';
import type { ScanResultRow } from '@/services/security/scans';
import en from '@/shared/i18n/messages/en.json';

const NOW = Date.UTC(2026, 11, 24, 12, 0, 0);

function flat(value: unknown, path = ''): string[] {
  if (!value || typeof value !== 'object') return [path];
  return Object.entries(value).flatMap(([key, item]) => flat(item, path ? `${path}.${key}` : key));
}

describe('check catalog', () => {
  it('has a unique key and a title for every check', () => {
    const texts = new Set(flat(en));
    expect(new Set(SECURITY_CHECKS.map((item) => item.key)).size).toBe(SECURITY_CHECKS.length);
    expect(SECURITY_CHECKS.filter((item) => !texts.has(`scan.check.${item.key}`)).map((item) => item.key)).toEqual([]);
  });

  it('narrows by depth, area and what is turned off', () => {
    const quick = chosenChecks({ depth: 'quick', areas: ['web'], off: ['security.web.development'] });
    expect(quick.map((item) => item.key)).toEqual(['security.web.source_maps']);
    expect(chosenChecks({ depth: 'deep', areas: [], off: [] })).toHaveLength(SECURITY_CHECKS.length);
  });

  it('places rules of other parts of the product', () => {
    expect([areaOfRule('redis.auth.off'), owaspOfRule('backup.failing'), areaOfRule('nope'), owaspOfRule('nope')]).toEqual(['access', 'A08', null, null]);
  });

  it('keeps the worst severity and short errors', () => {
    expect([worstOf(['INFO', null, 'CRIT', 'WARN']), worstOf([]), unreadable('k', 'e'.repeat(900)).reason?.length, failed('k', 'INFO', {}).state]).toEqual(['CRIT', null, 500, 'fail']);
  });
});

describe('scan scope and schedule', () => {
  const defaults = { depth: 'standard', areas: [], kinds: [], resourceIds: [], off: [], lookbackHours: 24 };

  it.each([null, undefined, 'x', 7, [], { depth: 'extreme' }, { lookbackHours: 0 }])('reads broken scope %j as the default', (value) => {
    expect(readScope(value)).toEqual(defaults);
  });

  it('keeps the chosen resources when a stored check no longer exists', () => {
    expect(readScope({ resourceIds: ['a'], off: ['security.retired'] }).resourceIds).toEqual(['a']);
  });

  it('reads notification settings', () => {
    expect(readNotify('broken')).toEqual({ channelIds: [], minSeverity: 'WARN', onlyNew: true, off: false });
    expect(readNotify({ off: true, minSeverity: 'CRIT' })).toMatchObject({ off: true, minSeverity: 'CRIT' });
  });

  it.each([
    [{ name: 'Nightly', cron: '20 3 * * *' }, true],
    [{ name: '  ', cron: '20 3 * * *' }, false],
    [{ name: 'Nightly', cron: 'every day' }, false],
    [{ name: 'Nightly', cron: '20 3 * * *', timeZone: 'Nowhere/City' }, false],
    [{ name: 'x'.repeat(81), cron: '20 3 * * *' }, false],
  ])('validates %j: %s', (value, ok) => {
    expect(scanProfileSchema.safeParse({ scope: {}, notify: {}, ...value }).success).toBe(ok);
  });

  const resource = (id: string, kind: ScanResource['kind'], over: Partial<ScanResource> = {}): ScanResource => ({ id, kind, clusterId: null, stackId: null, enabled: true, ...over });
  const all = [resource('s', 'stack'), resource('a', 'redis', { stackId: 's' }), resource('b', 'redis'), resource('c', 'redis', { enabled: false })];

  it('plans checks for enabled resources, with the project ones only for a whole scan', () => {
    const scope = readScope({ areas: ['access'] });
    expect(plannedChecks(scope, all)).toEqual({ checks: 3, pairs: 6, resources: 2 });
    expect(plannedChecks(readScope({ areas: ['secrets'] }), all)).toEqual({ checks: 3, pairs: 3, resources: 2 });
    expect(plannedChecks(readScope({ areas: ['secrets'], resourceIds: ['s'] }), all)).toEqual({ checks: 0, pairs: 0, resources: 1 });
    expect(plannedChecks(readScope({ areas: ['access'], kinds: ['postgres'] }), all)).toEqual({ checks: 0, pairs: 0, resources: 0 });
  });
});

describe('posture and plan', () => {
  const result = (check: string, state: ResultFact['state'], over: Partial<ResultFact> = {}): ResultFact => ({ check, area: 'access', state, severity: state === 'fail' ? 'WARN' : null, resourceId: 'r1', subject: '', ...over });

  it('counts passes and failures, and leaves skipped and unread out of the share', () => {
    const posture = postureOf([result('security.redis.no_password', 'fail', { severity: 'CRIT' }), result('security.redis.full_access', 'pass'), result('security.nats.no_auth', 'skip'), result('security.nats.open_links', 'error')]);
    expect(posture).toMatchObject({ passed: 1, failed: 1, share: 0.5, skipped: 1, unread: 1, crit: 1, warn: 0 });
    expect(posture.areas).toEqual([{ area: 'access', passed: 1, failed: 1, worst: 'CRIT' }]);
    expect(posture.owasp.map((item) => item.risk)).toEqual(['A01', 'A07']);
  });

  it('has no share when nothing could be judged', () => {
    expect(postureOf([result('security.nats.no_auth', 'skip')])).toMatchObject({ share: null, areas: [], owasp: [] });
    expect(postureOf([])).toMatchObject({ share: null, passed: 0 });
  });

  it('counts an accepted risk as passed', () => {
    const item = result('security.redis.no_password', 'fail');
    expect(postureOf([item], new Set([resultKey(item)]))).toMatchObject({ passed: 1, failed: 0, warn: 0, share: 1 });
  });

  it('orders the plan by severity and then by reach', () => {
    const input = (check: string, severity: PlanInput['severity'], resourceId: string): PlanInput => ({ check, severity, resourceId, resourceName: resourceId, subject: '', findingId: null, params: {} });
    const plan = actionPlan([input('security.web.headers', 'INFO', 'a'), input('security.redis.no_password', 'WARN', 'a'), input('security.redis.no_password', 'CRIT', 'b'), input('security.web.cors', 'WARN', 'a'), input('security.web.tls', 'WARN', 'a'), input('security.web.tls', 'WARN', 'b'), input('unknown', 'CRIT', 'a')]);
    expect(plan.map((step) => [step.check, step.term, step.targets.length])).toEqual([['security.redis.no_password', 'now', 2], ['security.web.tls', 'week', 2], ['security.web.cors', 'week', 1], ['security.web.headers', 'later', 1]]);
    expect(actionPlan([])).toEqual([]);
  });
});

describe('campaigns', () => {
  const reading = (over: Partial<AttackReading> = {}): AttackReading => ({ type: 'secrets', stage: 'attempt', severity: 'INFO', requests: 3, firstAt: NOW, lastAt: NOW + 10, peakPerMinute: 3, addresses: 1, sources: [{ address: '203.0.113.1', requests: 3, agent: 'curl/8', firstAt: NOW, lastAt: NOW + 10 }], routes: [{ method: 'GET', path: '/.env', requests: 3, answered: 0 }], answers: { ok: 0, redirect: 0, refused: 3, failed: 0 }, detail: {}, ...over });
  const campaign = (over: Partial<Campaign> = {}): Campaign => ({ id: 'c1', status: 'ACTIVE', ...startCampaign(reading(), NOW + 20, false), ...over });

  it('adds a later reading and never lowers stage or severity', () => {
    const risen = continueCampaign(campaign(), reading({ stage: 'breach', severity: 'CRIT', detail: { answeredPath: '/.env' }, firstAt: NOW + 100, lastAt: NOW + 200 }), NOW + 300, true);
    expect(risen).toMatchObject({ stage: 'breach', severity: 'CRIT', requests: 6, addresses: 1, startedAt: NOW, lastSeenAt: NOW + 200, partial: true, answers: { refused: 6 }, detail: { answeredPath: '/.env' } });
    const after = continueCampaign(campaign(risen), reading({ detail: { failing: 1 } }), NOW, false);
    expect(after).toMatchObject({ stage: 'breach', severity: 'CRIT', readUntil: NOW + 300, partial: true, detail: { answeredPath: '/.env' } });
  });

  it('merges sources and routes without changing the originals', () => {
    const first = reading();
    const sources = mergeSources(first.sources, [{ ...first.sources[0], requests: 2, agent: '', lastAt: NOW + 50 }]);
    expect(sources).toEqual([expect.objectContaining({ requests: 5, agent: 'curl/8', lastAt: NOW + 50 })]);
    expect(mergeRoutes(first.routes, first.routes)[0].requests).toBe(6);
    expect([first.sources[0].requests, first.routes[0].requests]).toEqual([3, 3]);
  });

  it('ends only an active campaign that went quiet', () => {
    const at = campaign().lastSeenAt;
    expect([isOver(campaign(), at + CAMPAIGN_QUIET_MS), isOver(campaign(), at + CAMPAIGN_QUIET_MS + 1), isOver(campaign({ status: 'DISMISSED' }), at + 86_400_000)]).toEqual([false, true, false]);
  });

  it('raises one finding for each group of active campaigns', () => {
    const hits = campaignHits([campaign(), campaign({ id: 'c2', type: 'admin', severity: 'WARN', requests: 40 }), campaign({ id: 'c3', stage: 'breach', severity: 'CRIT' }), campaign({ id: 'c4', status: 'ENDED' })]);
    expect(hits.map((item) => [item.ruleKey, item.severity])).toEqual([['security.attack.probe', 'WARN'], ['security.attack.breach', 'CRIT']]);
    expect(hits[0].params).toEqual({ type: 'msg:attack.type.admin', requests: 43, addresses: 1, address: '203.0.113.1', route: '/.env' });
    expect(campaignHits([])).toEqual([]);
  });
});

describe('blocking', () => {
  it.each([
    ['8.8.8.8', null],
    ['2606:4700:4700::1111', null],
    ['203.0.112.0/20', 'allowed'],
    ['8.0.0.0/19', 'wide'],
    ['8.8.0.0/20', null],
    ['2606:4700::/39', 'wide'],
    ['2606:4700::/40', null],
    ['10.0.0.1', 'private'],
    ['::ffff:192.168.0.1', 'private'],
    ['fd00::1', 'private'],
    ['203.0.113.9', 'allowed'],
    ['shop.example.com', 'invalid'],
    ['', 'invalid'],
  ])('%s is refused as %s', (address, refusal) => {
    expect(blockRefusal(address, ['203.0.113.0/24', 'junk']).refusal).toBe(refusal);
  });

  it('knows an address that is blocked already', () => {
    expect(blockRefusal(' 2606:4700:4700:0::1111 ', [], ['2606:4700:4700::1111']).refusal).toBe('already');
  });

  it('is ready only with what the method needs', () => {
    const base = blockingSchema.parse({});
    expect([blockingReady(base), blockingReady({ ...base, method: 'gcp_firewall' }), blockingReady({ ...base, method: 'gcp_firewall', account: 'demo-shop' }), blockingReady({ ...base, method: 'cloud_armor', account: 'demo-shop' }), blockingReady({ ...base, method: 'cloud_armor', account: 'demo-shop', policy: 'edge' })]).toEqual([true, false, true, false, true]);
    expect(blockingSchema.safeParse({ network: 'Bad Name' }).success).toBe(false);
    expect(readTarget({ priority: 'x' }).priority).toBeNull();
    expect(ARMOR_ADDRESSES_MAX).toBe(10);
  });

  const body = (addresses: string[], kind: string) => blockSnippets(addresses).find((item) => item.kind === kind)!.body;
  const both = ['2001:db8::/48', '192.0.2.1', 'junk; allow all'];

  it('writes lines for every tool, IPv4 first, unreadable ones left out', () => {
    const all = blockSnippets(both);
    expect(all.map((item) => item.kind)).toEqual([...SNIPPETS]);
    for (const item of all) {
      expect(item.body, item.kind).toContain('192.0.2.1');
      expect(item.body, item.kind).toContain('2001:db8::');
      expect(item.body, item.kind).not.toContain('junk');
    }
    expect(blockSnippets(['junk'])).toEqual([]);
  });

  it.each([
    ['nginx', 'deny 192.0.2.1;\ndeny 2001:db8::/48;\n'],
    ['caddy', '@blocked remote_ip 192.0.2.1 2001:db8::/48\nabort @blocked\n'],
    ['haproxy', 'acl blocked src 192.0.2.1 2001:db8::/48\nhttp-request deny if blocked\n'],
  ])('writes %s', (kind, expected) => {
    expect(body(both, kind)).toBe(expected);
  });

  it('writes prefix lengths for envoy, matchers for traefik and apache', () => {
    expect(body(['192.0.2.1', '2001:db8::1'], 'envoy')).toContain('{ address_prefix: "192.0.2.1", prefix_len: 32 }');
    expect(body(['2001:db8::1'], 'envoy')).toContain('{ address_prefix: "2001:db8::1", prefix_len: 128 }');
    expect(body(both, 'traefik')).toContain('ClientIP(`192.0.2.1`) || ClientIP(`2001:db8::/48`)');
    expect(body(both, 'apache')).toContain('Require not ip 2001:db8::/48');
  });

  it('uses ip6tables for IPv6 and iptables for IPv4', () => {
    expect(body(['2001:db8::1'], 'iptables')).toBe('sudo ip6tables -I INPUT -s 2001:db8::1 -j DROP\n');
    expect(body(['192.0.2.1'], 'iptables')).toBe('sudo iptables -I INPUT -s 192.0.2.1 -j DROP\nsudo iptables -I DOCKER-USER -s 192.0.2.1 -j DROP\n');
  });

  it('writes a ufw line that ufw accepts for IPv6', () => {
    expect(body(['2001:db8::1'], 'ufw')).toBe('sudo ufw prepend deny from 2001:db8::1\n');
  });

  it('names rules and prefixes', () => {
    expect([cidrText('192.0.2.7'), cidrText('2001:db8::/48'), cidrText('junk')]).toEqual(['192.0.2.7/32', '2001:db8::/48', 'junk']);
    expect(firewallName('default', 4)).toBe('wizmoni-blocked-ipv4-default');
    expect(firewallName(`${'n'.repeat(41)}-${'m'.repeat(20)}`, 6)).toMatch(/^.{1,62}[a-z0-9]$/);
  });
});

describe('settings', () => {
  it.each([null, undefined, {}, 'broken'])('reads %j as the defaults', (value) => {
    expect(readSecuritySettings(value)).toMatchObject({ keyRotationDays: 90, keepDays: 180, lastScan: null, accepted: [], seeded: false, watch: { everyMin: 5 }, blocking: { method: 'manual' } });
  });

  const accepted = { resourceId: null, check: 'security.web.tls', at: NOW };

  it('keeps the parts that can still be read', () => {
    const read = readSecuritySettings({ keyRotationDays: 1, watch: { everyMin: 2 }, blocking: { hours: -1 }, accepted: [accepted], seeded: true });
    expect(read).toMatchObject({ keyRotationDays: 90, seeded: true, watch: { everyMin: 2 }, blocking: { hours: 24 }, accepted: [{ check: 'security.web.tls', severity: 'CRIT' }] });
  });

  it('keeps how long data is kept when one accepted risk cannot be read', () => {
    expect(readSecuritySettings({ keepDays: 730, accepted: [{ check: 1 }] }).keepDays).toBe(730);
  });

  it.each([
    [{ allow: ['192.0.2.0/24', ' 2001:db8::1 '] }, true],
    [{ allow: ['shop.example.com'] }, false],
    [{ allow: [''] }, false],
    [{ limits: { loginFailures: 1, spreadFailures: 10, floodPerMinute: 30, missingRoutes: 5, botShare: 50 } }, false],
    [{ everyMin: 61 }, false],
    [{ off: ['sqli'] }, true],
    [{ off: ['magic'] }, false],
  ])('validates watch %j: %s', (value, ok) => {
    expect(watchSchema.safeParse(value).success).toBe(ok);
  });

  it('wants the critical days below the warning days', () => {
    const input = { keyRotationDays: '90', secretRotationDays: '180', warnDays: '7', critDays: '7', exposureScan: true };
    expect(securitySettingsInputSchema.safeParse(input).error?.issues[0].message).toBe('security.settings.error.days');
    expect(securitySettingsInputSchema.safeParse({ ...input, critDays: '6' }).success).toBe(true);
  });
});

describe('whole number scale', () => {
  it.each([
    [-Infinity, [0, 1]],
    [0, [0, 1]],
    [1, [0, 1]],
    [4, [0, 1, 2, 3, 4]],
    [5, [0, 2, 4, 6]],
    [10, [0, 3, 6, 9, 12]],
    [1001, [0, 251, 502, 753, 1004]],
  ])('scales a peak of %s', (peak, ticks) => {
    expect(wholeScale(peak)).toEqual({ max: ticks[ticks.length - 1], ticks });
  });
});

describe('export', () => {
  const words: ResultWords = { check: (row) => row.check, message: (row) => row.subject, state: (row) => row.state, severity: (row) => row.severity ?? '', area: (row) => row.area };
  const row = (over: Partial<ScanResultRow> = {}): ScanResultRow => ({ id: '1', resourceId: 'r', resourceName: 'demo-shop', resourceKind: 'redis', check: 'check', area: 'access', subject: 'message', state: 'fail', severity: 'WARN', params: {}, evidence: {}, reason: null, at: NOW, accepted: false, rule: 'check', fixes: 0, ...over });
  const csv = (subject: string) => scanCsv([row({ subject })], words, ['h'], () => 'A01');

  it('writes a header, a mark for spreadsheets and CRLF lines', () => {
    expect(csv('message')).toBe('\uFEFFh\r\ndemo-shop,redis,access,check,A01,fail,WARN,message,2026-12-24T12:00:00.000Z\r\n');
  });

  it.each([
    ['=1+1', "'=1+1"],
    ['+1', "'+1"],
    ['-1', "'-1"],
    ['@sum', "'@sum"],
    ['\tx', "'\tx"],
    ['=a,"b"', '"\'=a,""b"""'],
    ['a,b', '"a,b"'],
    ['a;b', '"a;b"'],
    ['a\nb', '"a\nb"'],
    ['', ''],
  ])('makes %j safe', (input, output) => {
    expect(csv(input)).toContain(`,WARN,${output},2026`);
  });

  const markdown = (rows: ScanResultRow[]) => scanMarkdown({ title: 'Scan', at: 'today', rows, words, fixes: () => ['close it'], labels: { failed: 'Failed', unread: 'Unread', passed: 'Passed', fix: 'Fix', none: 'Nothing' } });

  it('lists failures worst first, leaves accepted ones out and counts passes', () => {
    const text = markdown([row({ resourceName: 'later', severity: 'INFO' }), row({ resourceName: 'first', severity: 'CRIT' }), row({ resourceName: 'hidden', accepted: true }), row({ state: 'pass', severity: null }), row({ state: 'error', resourceName: 'dark', severity: null }), row({ state: 'skip', resourceName: 'skipped' })]);
    expect(text).toContain('## Failed (2)');
    expect(text.indexOf('first')).toBeLessThan(text.indexOf('later'));
    expect(text).not.toMatch(/hidden|skipped/);
    expect(text).toContain('- dark · check: message');
    expect(text).toContain('## Passed\n\n1\n');
    expect(text).toContain('Fix:\n\n1. close it');
  });

  it('says when nothing failed and keeps foreign text from becoming markup', () => {
    expect(markdown([])).toContain('## Failed (0)\n\nNothing');
    expect(markdown([row({ subject: '<img>\n# [x](y) a|b' })])).toContain('\\<img\\> # \\[x\\](y) a\\|b');
  });
});
