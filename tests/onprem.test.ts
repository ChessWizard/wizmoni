import { describe, expect, it } from 'vitest';
import { INSTALL_ACCESS, can, modeFor, modesFor } from '@/core/onprem/access';
import type { AttentionInput } from '@/core/onprem/attention';
import { attentionOf } from '@/core/onprem/attention';
import { DAY_MS, addMonths, dayEnd, dayOf, dayStart, daysSince, daysUntil, isDay } from '@/core/onprem/dates';
import { entitlementOf, licenceDates, licenceInputSchema, licencePayload, licenceState, plansSchema, reminderDue, renewalBase, renewalTerm, suggestedDates, toldAtIssue } from '@/core/onprem/licence';
import { ecrRegion, formatCode, installationSchema, looksPrivate, normaliseCode, registrySchema } from '@/core/onprem/model';
import type { Offer, ReleaseFacts } from '@/core/onprem/release';
import { manifestFromInput, manifestText, offerFor, offeredTo, parseImageLine, parseManifest, releaseInputSchema, releaseMoves, releaseWarnings, supportOf, upgradePath } from '@/core/onprem/release';
import { factsOf, parseReportFile, reportSchema, troubled } from '@/core/onprem/report';
import { canMove, outcomeOf, planInputSchema, progressSchema, shownSteps, turnOf, windowState, withStep } from '@/core/onprem/upgrade';
import { cleanVersion, compareVersions, lineOf, lowestVersion, parseVersion } from '@/core/onprem/version';
import { projectHas } from '@/core/projects/traits';
import { PROJECT_SECTIONS, opensItem } from '@/features/shell/nav';

const NOW = Date.parse('2026-12-23T10:00:00Z');
const day = (offset: number) => dayOf(NOW + offset * DAY_MS);

function release(version: string, rest: Partial<ReleaseFacts> = {}): ReleaseFacts {
  return { version, state: 'stable', kind: 'feature', releasedAt: NOW - 30 * DAY_MS, minFrom: null, requiredStop: false, reversible: true, signed: true, deadline: null, ...rest };
}

const FULL = { valid: true, until: null };

describe('project types', () => {
  it('opens the installation part for on-premises and hybrid projects only', () => {
    expect(projectHas('ONPREM', 'installation')).toBe(true);
    expect(projectHas('HYBRID', 'installation')).toBe(true);
    expect(projectHas('CLOUD', 'installation')).toBe(false);
    expect(projectHas(undefined, 'installation')).toBe(false);
    expect(projectHas('SOMETHING', 'installation')).toBe(false);
  });

  it('shows the entry in the menu by the type of the project, then by what a person may see', () => {
    const item = PROJECT_SECTIONS.flatMap((section) => section.items).find((entry) => entry.segment === 'onprem');
    if (!item) throw new Error('no entry');
    expect(['CLOUD', 'ONPREM', 'HYBRID'].map((environment) => opensItem(item, { environment }))).toEqual([false, true, true]);
    expect(opensItem(item, { environment: 'ONPREM', segments: ['insights'] })).toBe(false);
    expect(opensItem(item, { environment: 'ONPREM', segments: ['insights', 'onprem'] })).toBe(true);
    expect(opensItem(item, { environment: 'CLOUD', segments: ['onprem'] })).toBe(false);
    const untyped = PROJECT_SECTIONS.flatMap((section) => section.items).filter((entry) => !entry.trait);
    expect(untyped.every((entry) => opensItem(entry, { environment: 'CLOUD' }))).toBe(true);
  });

  it('derives what works by itself from the access an installation has', () => {
    expect(INSTALL_ACCESS.map((access) => [can(access, 'reports'), can(access, 'images')])).toEqual([[true, true], [false, true], [false, false]]);
    expect(modesFor('connected')).toEqual(['customer', 'managed', 'bundle']);
    expect(modesFor('limited')).toEqual(['bundle']);
    expect(modesFor('offline')).toEqual(['bundle']);
    expect(modeFor('offline', 'managed')).toBe('bundle');
    expect(modeFor('connected', 'managed')).toBe('managed');
    expect(can('nonsense', 'managed')).toBe(false);
  });
});

describe('versions', () => {
  it('reads semantic versions and refuses anything else', () => {
    expect(parseVersion('v1.6.0')).toEqual({ major: 1, minor: 6, patch: 0, pre: [] });
    expect(cleanVersion(' v2.0.0-rc.1 ')).toBe('2.0.0-rc.1');
    for (const wrong of ['1.6', '01.2.3', '1.2.3+build', 'latest', '', '1.2.3-', '1.2.3 && ls', '9999999999.0.0']) expect(cleanVersion(wrong), wrong).toBeNull();
  });

  it('orders versions as semantic versioning does', () => {
    const ordered = ['1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta', '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.1', '1.0.0', '1.0.1', '1.2.0', '1.10.0', '2.0.0'];
    expect([...ordered].reverse().sort(compareVersions)).toEqual(ordered);
    expect(lowestVersion(['1.10.0', '1.9.3', '2.0.0'])).toBe('1.9.3');
    expect(lowestVersion([])).toBeNull();
    expect(lineOf('1.10.4')).toBe('1.10');
  });
});

describe('upgrade paths', () => {
  const releases = [release('1.2.0'), release('1.3.0'), release('1.4.0', { requiredStop: true }), release('1.5.0'), release('1.6.0', { minFrom: '1.4.0' }), release('1.6.1', { minFrom: '1.4.0' })];

  it('goes straight to the newest when nothing is in the way', () => {
    expect(upgradePath('1.5.0', '1.6.1', releases)).toEqual(['1.6.1']);
  });

  it('never skips a required stop', () => {
    expect(upgradePath('1.2.0', '1.6.1', releases)).toEqual(['1.4.0', '1.6.1']);
    expect(upgradePath('1.4.0', '1.6.1', releases)).toEqual(['1.6.1']);
  });

  it('honours the oldest version a release can be upgraded from', () => {
    const list = [release('1.0.0'), release('1.3.0'), release('2.0.0', { minFrom: '1.3.0' })];
    expect(upgradePath('1.0.0', '2.0.0', list)).toEqual(['1.3.0', '2.0.0']);
    expect(upgradePath('1.0.0', '2.0.0', [list[0], list[2]])).toBeNull();
  });

  it('is empty when the version is already there', () => {
    expect(upgradePath('1.6.1', '1.6.1', releases)).toEqual([]);
  });
});

describe('what an installation is offered', () => {
  it('keeps pilot releases for pilot customers and drafts for nobody', () => {
    expect(offeredTo('stable', 'pilot')).toBe(false);
    expect(offeredTo('pilot', 'pilot')).toBe(true);
    for (const state of ['draft', 'withdrawn'] as const) expect(offeredTo('pilot', state)).toBe(false);
    const releases = [release('1.5.0'), release('1.6.0', { state: 'pilot' }), release('1.7.0', { state: 'draft' })];
    expect(offerFor('1.4.0', 'stable', FULL, releases)).toMatchObject({ newest: '1.5.0', target: '1.5.0', behind: 1 });
    expect(offerFor('1.4.0', 'pilot', FULL, releases)).toMatchObject({ newest: '1.6.0', target: '1.6.0', behind: 2 });
  });

  it('offers what was released before the update entitlement ended and nothing newer', () => {
    const until = NOW - 10 * DAY_MS;
    const releases = [release('1.5.0', { releasedAt: NOW - 20 * DAY_MS }), release('1.6.0', { releasedAt: NOW - 5 * DAY_MS })];
    expect(offerFor('1.4.0', 'stable', { valid: true, until }, releases)).toMatchObject({ newest: '1.6.0', target: '1.5.0', next: '1.5.0', blocked: 'licence' });
    expect(offerFor('1.5.0', 'stable', { valid: true, until }, releases)).toMatchObject({ newest: '1.6.0', target: null, blocked: 'licence' });
    expect(offerFor('1.4.0', 'stable', { valid: false, until: null }, releases)).toMatchObject({ target: null, blocked: 'licence' });
  });

  it('names a security release and the earliest date to be on it', () => {
    const releases = [release('1.5.1', { kind: 'security', deadline: NOW + 3 * DAY_MS }), release('1.6.0', { deadline: NOW + 9 * DAY_MS })];
    expect(offerFor('1.5.0', 'stable', FULL, releases)).toMatchObject({ security: '1.5.1', deadline: NOW + 3 * DAY_MS, target: '1.6.0' });
    expect(offerFor('1.6.0', 'stable', FULL, releases)).toMatchObject({ security: null, newest: null, deadline: null, blocked: null });
  });

  it('says that the version is unknown instead of guessing a path', () => {
    expect(offerFor(null, 'stable', FULL, [release('1.6.0')])).toMatchObject({ blocked: 'version', fresh: '1.6.0', path: [], behind: 0, security: null });
  });

  it('falls back to the newest reachable release when the newest cannot be reached', () => {
    const releases = [release('1.5.0'), release('2.0.0', { minFrom: '1.9.0' })];
    expect(offerFor('1.4.0', 'stable', FULL, releases)).toMatchObject({ newest: '2.0.0', target: '1.5.0', path: ['1.5.0'], blocked: 'path' });
  });
});

describe('the support window', () => {
  const releases = [release('1.3.0'), release('1.4.0'), release('1.4.2'), release('1.5.0'), release('1.6.0'), release('1.7.0-rc.1', { state: 'pilot' })];

  it('counts release lines, not patch releases', () => {
    expect(supportOf('1.6.0', releases, 3)).toBe('current');
    expect(supportOf('1.5.0', releases, 3)).toBe('supported');
    expect(supportOf('1.4.2', releases, 3)).toBe('ending');
    expect(supportOf('1.3.0', releases, 3)).toBe('ended');
  });

  it('does not call a version unsupported when the lines between are not recorded', () => {
    expect(supportOf('1.1.0', [release('1.6.0')], 3)).toBe('unknown');
    expect(supportOf(null, releases, 3)).toBe('unknown');
    expect(supportOf('1.6.0', [], 3)).toBe('unknown');
  });
});

describe('release manifests', () => {
  const digest = `sha256:${'a'.repeat(64)}`;
  const base = { format: 1, product: 'orders-suite', version: '1.6.0', kind: 'feature', released: '2026-12-20', from: '1.4.0', reversible: true, images: [{ name: 'api', ref: 'registry.example.com/shop/orders-api', digest, tag: '1.6.0' }] };
  const read = (rest: object) => parseManifest(JSON.stringify({ ...base, ...rest }));

  it('reads a manifest and fills in what is optional', () => {
    const parsed = read({});
    if ('problem' in parsed) throw new Error(parsed.problem);
    expect(parsed.manifest).toMatchObject({ stop: false, steps: [], env: {}, health: { seconds: 180 }, notes: {} });
  });

  it('refuses anything a server could be tricked with', () => {
    expect(read({ steps: [{ name: 'x', run: '../../etc/passwd' }], bundle: { sha256: 'b'.repeat(64) } })).toHaveProperty('problem');
    expect(read({ steps: [{ name: 'x', run: '/bin/sh' }], bundle: { sha256: 'b'.repeat(64) } })).toHaveProperty('problem');
    expect(read({ steps: [{ name: 'x', run: 'a.sh; rm -rf /' }], bundle: { sha256: 'b'.repeat(64) } })).toHaveProperty('problem');
    expect(read({ steps: [{ name: 'x', run: 'a.sh', do: 'up' }], bundle: { sha256: 'b'.repeat(64) } })).toHaveProperty('problem');
    expect(read({ steps: [{ name: 'x\nbad', do: 'up' }] })).toHaveProperty('problem');
    expect(read({ env: { TAG: '$(whoami)' } })).toHaveProperty('problem');
    expect(read({ env: { 'A B': 'x' } })).toHaveProperty('problem');
    expect(read({ images: [{ name: 'api', ref: 'registry.example.com/x y', digest }] })).toHaveProperty('problem');
    expect(read({ images: [{ name: 'api', ref: 'registry.example.com/x', digest: 'sha256:short' }] })).toHaveProperty('problem');
    expect(read({ health: { url: 'http://localhost/`id`' } })).toHaveProperty('problem');
    expect(read({ version: 'v1.6.0' })).toHaveProperty('problem');
    expect(read({ released: '2026-02-31' })).toHaveProperty('problem');
    expect(parseManifest('{')).toEqual({ problem: 'not JSON' });
  });

  it('refuses scripts without a bundle and an impossible start version', () => {
    expect(read({ steps: [{ name: 'Back up', run: 'scripts/backup.sh' }] })).toEqual({ problem: 'steps: run needs a bundle' });
    expect(read({ from: '1.6.0' })).toEqual({ problem: 'from: must be older than the version' });
  });

  it('needs to be told whether going back is possible', () => {
    const rest: Partial<typeof base> = { ...base };
    delete rest.reversible;
    expect(parseManifest(JSON.stringify(rest))).toHaveProperty('problem');
  });

  it('warns about a release without a way back or that jumps over a required stop', () => {
    const parsed = read({ reversible: false, from: '1.2.0' });
    if ('problem' in parsed) throw new Error(parsed.problem);
    expect(releaseWarnings(parsed.manifest, [release('1.4.0', { requiredStop: true })])).toEqual(['noBackup', 'gap', 'noHealth']);
    const warningsFor = (rest: Record<string, unknown>) => {
      const other = read({ bundle: { sha256: 'b'.repeat(64) }, health: { url: 'http://127.0.0.1:8080/health' }, ...rest });
      if ('problem' in other) throw new Error(other.problem);
      return releaseWarnings(other.manifest, [release('1.4.0', { requiredStop: true })]);
    };
    const backup = { name: 'Back up', run: 'backup.sh' };
    expect(warningsFor({ reversible: false, steps: [{ ...backup, changes: false }] })).toEqual([]);
    expect(warningsFor({ reversible: false, steps: [backup] })).toEqual(['backupChanges']);
    expect(warningsFor({ reversible: true, steps: [backup] })).toEqual([]);
  });

  it('builds the same manifest from the form', () => {
    const input = releaseInputSchema.parse({ version: 'v1.6.0', kind: 'security', released: '2026-12-20', minFrom: '1.4.0', notes: { en: 'Fixes', tr: '' }, images: [`registry.example.com/shop/orders-api:1.6.0@${digest}`, ''], env: ['IMAGE_TAG=1.6.0'], downtimeMin: 5 });
    const made = manifestFromInput('orders-suite', input);
    if ('error' in made) throw new Error(made.error);
    const parsed = parseManifest(manifestText(made.manifest));
    expect(parsed).toEqual({ manifest: made.manifest });
    expect(made.manifest).toMatchObject({ version: '1.6.0', images: [{ name: 'orders-api', tag: '1.6.0', digest }], env: { IMAGE_TAG: '1.6.0' }, downtime: 5, notes: { en: 'Fixes' } });
    expect(manifestFromInput('orders-suite', { ...input, images: ['registry.example.com/shop/orders-api:1.6.0'] })).toMatchObject({ error: 'products.error.imageLine' });
    expect(manifestFromInput('orders-suite', { ...input, env: ['IMAGE_TAG=a b'] })).toMatchObject({ error: 'products.error.envLine' });
    expect(manifestFromInput('orders-suite', { ...input, minFrom: '1.7.0' })).toMatchObject({ error: 'products.error.minFromNewer' });
  });

  it('reads image lines with a registry port', () => {
    expect(parseImageLine(`localhost:5000/orders-api:1.6.0@${digest}`)).toMatchObject({ ref: 'localhost:5000/orders-api', tag: '1.6.0', name: 'orders-api' });
    expect(parseImageLine(`registry.example.com/orders-api@${digest}`)).toMatchObject({ ref: 'registry.example.com/orders-api' });
    expect(parseImageLine('orders-api')).toBeNull();
  });

  it('lets a release move forward, be withdrawn and come back', () => {
    expect(releaseMoves('draft')).toEqual(['pilot', 'stable']);
    expect(releaseMoves('stable')).toEqual(['withdrawn']);
    expect(releaseMoves('withdrawn')).toContain('stable');
  });
});

describe('licences', () => {
  const dates = (expiresAt: number | null, state = 'active', startsAt = NOW - 100 * DAY_MS, updatesUntil: number | null = null) => ({ state, startsAt, expiresAt, updatesUntil });

  it('has one state at a time', () => {
    expect(licenceState(dates(NOW + 200 * DAY_MS), NOW)).toBe('active');
    expect(licenceState(dates(null), NOW)).toBe('active');
    expect(licenceState(dates(NOW + 30 * DAY_MS), NOW)).toBe('expiring');
    expect(licenceState(dates(NOW - 1), NOW)).toBe('expired');
    expect(licenceState(dates(NOW + 200 * DAY_MS, 'active', NOW + DAY_MS), NOW)).toBe('waiting');
    expect(licenceState(dates(NOW + 200 * DAY_MS, 'withdrawn'), NOW)).toBe('withdrawn');
    expect(licenceState(dates(NOW - 1, 'replaced'), NOW)).toBe('replaced');
  });

  it('gives no update entitlement without a valid licence', () => {
    expect(entitlementOf(null, NOW).valid).toBe(false);
    expect(entitlementOf(dates(NOW - 1), NOW).valid).toBe(false);
    expect(entitlementOf(dates(null, 'active', NOW - DAY_MS, NOW + DAY_MS), NOW)).toEqual({ valid: true, until: NOW + DAY_MS });
  });

  it('reminds at 60, 30 and 7 days and on the day, once each', () => {
    const ends = dayEnd(day(100));
    const heard: number[] = [];
    let told = toldAtIssue(ends, NOW);
    expect(told).toBeNull();
    for (let passed = 0; passed <= 110; passed += 1) {
      const due = reminderDue(ends, told, NOW + passed * DAY_MS);
      if (due !== null) {
        heard.push(due);
        told = due;
      }
    }
    expect(heard).toEqual([60, 30, 7, 0]);
  });

  it('does not repeat missed reminders and does not remind at once about a short licence', () => {
    const ends = dayEnd(day(14));
    const told = toldAtIssue(ends, NOW);
    expect(told).toBe(30);
    expect(reminderDue(ends, told, NOW)).toBeNull();
    expect(reminderDue(ends, told, NOW + 8 * DAY_MS)).toBe(7);
    expect(reminderDue(dayEnd(day(5)), 60, NOW)).toBe(7);
    expect(reminderDue(null, null, NOW)).toBeNull();
  });

  it('suggests dates from the plan and keeps the days that are left when renewing', () => {
    expect(suggestedDates({ months: 12, updatesMonths: 12 }, '2026-12-23')).toEqual({ expiresOn: '2027-12-22', updatesOn: '2027-12-22' });
    expect(suggestedDates({ months: null, updatesMonths: 12 }, '2026-12-23')).toEqual({ expiresOn: null, updatesOn: '2027-12-22' });
    expect(suggestedDates({ months: 1, updatesMonths: 1 }, '2027-01-31')).toEqual({ expiresOn: '2027-02-27', updatesOn: '2027-02-27' });
    expect(renewalBase(dayEnd('2027-01-31'), '2026-12-23')).toBe('2027-02-01');
    expect(renewalBase(dayEnd('2026-11-30'), '2026-12-23')).toBe('2026-12-23');
    expect(renewalBase(null, '2026-12-23')).toBe('2026-12-23');
  });

  it('renews early without leaving a day uncovered or losing one', () => {
    const current = { state: 'expiring' as const, startsAt: dayStart('2026-02-01'), expiresAt: dayEnd('2027-01-31') };
    expect(renewalTerm(current, '2026-12-23')).toEqual({ startsOn: '2026-12-23', countFrom: '2027-02-01', gap: false });
    expect(suggestedDates({ months: 12, updatesMonths: 12 }, renewalTerm(current, '2026-12-23').countFrom)).toEqual({ expiresOn: '2028-01-31', updatesOn: '2028-01-31' });
    expect(renewalTerm(current, '2026-12-23', '2027-01-10')).toEqual({ startsOn: '2027-01-10', countFrom: '2027-02-01', gap: true });
    expect(renewalTerm(current, '2026-12-23', '2027-03-01')).toEqual({ startsOn: '2027-03-01', countFrom: '2027-03-01', gap: true });
    expect(renewalTerm({ ...current, state: 'expired', expiresAt: dayEnd('2026-11-30') }, '2026-12-23')).toEqual({ startsOn: '2026-12-23', countFrom: '2026-12-23', gap: false });
    expect(renewalTerm({ ...current, state: 'waiting', startsAt: dayStart('2027-01-01') }, '2026-12-23')).toEqual({ startsOn: '2027-01-01', countFrom: '2027-01-01', gap: false });
    expect(renewalTerm({ ...current, state: 'active', expiresAt: null }, '2026-12-23')).toEqual({ startsOn: '2026-12-23', countFrom: '2026-12-23', gap: false });
    expect(renewalTerm(null, '2026-12-23')).toEqual({ startsOn: '2026-12-23', countFrom: '2026-12-23', gap: false });
  });

  it('refuses dates that end before they start and limits written twice', () => {
    const input = { plan: 'standard', startsOn: '2026-12-23', expiresOn: '2027-12-22', updatesOn: '2027-12-22' };
    expect(licenceInputSchema.safeParse(input).success).toBe(true);
    expect(licenceInputSchema.safeParse({ ...input, expiresOn: '2026-12-01' }).error?.issues[0].message).toBe('onprem.error.expiresBefore');
    expect(licenceInputSchema.safeParse({ ...input, updatesOn: '2026-12-01' }).error?.issues[0].message).toBe('onprem.error.updatesBefore');
    expect(licenceInputSchema.safeParse({ ...input, limits: [{ key: 'users', value: 1 }, { key: 'users', value: 2 }] }).error?.issues[0].message).toBe('products.error.limitTwice');
    expect(plansSchema.safeParse([{ key: 'a', name: 'A' }, { key: 'a', name: 'B' }]).error?.issues[0].message).toBe('products.error.planTwice');
  });

  it('writes the dates and limits into the signed content', () => {
    const input = licenceInputSchema.parse({ plan: 'standard', contract: 'C-12', startsOn: '2026-12-23', expiresOn: '2027-12-22', updatesOn: null, servers: 3, limits: [{ key: 'users', value: 500 }], features: ['sso', 'sso'] });
    const payload = licencePayload({ product: 'orders-suite', installation: 'i1', serial: 'LIC-1', customer: 'Example Ltd', issuedAt: NOW, input, machines: [] });
    expect(payload).toEqual({ iss: 'orders-suite', sub: 'i1', jti: 'LIC-1', iat: Math.floor(NOW / 1000), customer: 'Example Ltd', plan: 'standard', contract: 'C-12', starts: '2026-12-23T00:00:00Z', expires: '2027-12-22T23:59:59Z', updatesUntil: null, servers: 3, machines: [], limits: { users: 500 }, features: ['sso'] });
    expect(payload).not.toHaveProperty('exp');
    expect(licenceDates(input).expiresAt?.toISOString()).toBe('2027-12-22T23:59:59.000Z');
  });

  it('counts the days since a licence ended from the day after its last day', () => {
    const end = dayEnd('2026-12-20');
    expect(daysSince(end, end)).toBe(1);
    expect(daysSince(end, dayStart('2026-12-20'))).toBe(0);
    expect(daysSince(end, Date.parse('2026-12-21T00:00:05Z'))).toBe(1);
    expect(daysSince(end, Date.parse('2026-12-23T10:00:00Z'))).toBe(3);
  });

  it('counts calendar days and months', () => {
    expect(isDay('2026-02-29')).toBe(false);
    expect(isDay('2028-02-29')).toBe(true);
    expect(addMonths('2026-12-31', 2)).toBe('2027-02-28');
    expect(daysUntil(dayStart('2026-12-24'), NOW)).toBe(1);
  });
});

describe('upgrades', () => {
  const servers = (...states: string[]) => states.map((state, index) => ({ serverId: `s${index}`, name: `server-${index}`, position: index, state }));

  it('lets one server upgrade at a time and stops at the first problem', () => {
    expect(turnOf(servers('waiting', 'waiting'))?.serverId).toBe('s0');
    expect(turnOf(servers('done', 'waiting'))?.serverId).toBe('s1');
    expect(turnOf(servers('rolledback', 'waiting'))).toBeNull();
    expect(turnOf(servers('done', 'done'))).toBeNull();
    expect(outcomeOf(servers('done', 'waiting'))).toBeNull();
    expect(outcomeOf(servers('done', 'done'))).toBe('done');
    expect(outcomeOf(servers('done', 'rolledback'))).toBe('rolledback');
    expect(outcomeOf([])).toBeNull();
  });

  it('cannot start before the customer approved it', () => {
    expect(canMove('planned', 'running')).toBe(false);
    expect(canMove('planned', 'approved')).toBe(true);
    expect(canMove('approved', 'running')).toBe(true);
    expect(canMove('done', 'running')).toBe(false);
    expect(canMove('nonsense', 'done')).toBe(false);
  });

  it('knows whether the window is open', () => {
    expect(windowState({ startsAt: NOW + 1, endsAt: NOW + 2 }, NOW)).toBe('early');
    expect(windowState({ startsAt: NOW - 1, endsAt: NOW + 2 }, NOW)).toBe('open');
    expect(windowState({ startsAt: NOW - 2, endsAt: NOW - 1 }, NOW)).toBe('over');
    expect(windowState({ startsAt: null, endsAt: null }, NOW)).toBe('open');
  });

  it('keeps one line per step and closes the one that was running', () => {
    let steps = withStep([], { state: 'running', step: 'Back up', stepState: 'running' }, NOW);
    steps = withStep(steps, { state: 'running', step: 'Back up', stepState: 'done', seconds: 12 }, NOW + 12_000);
    steps = withStep(steps, { state: 'running', step: 'Start', stepState: 'running' }, NOW + 13_000);
    expect(steps).toEqual([
      { name: 'Back up', state: 'done', at: NOW, seconds: 12, code: null },
      { name: 'Start', state: 'running', at: NOW + 13_000, seconds: null, code: null },
    ]);
    expect(withStep(steps, { state: 'done' }, NOW)).toEqual(steps);
  });

  it('shows a step that never ended as failed once something else happened', () => {
    const step = (name: string, state: 'running' | 'done') => ({ name, state, at: NOW, seconds: null, code: null });
    const states = (over: boolean, ...steps: ReturnType<typeof step>[]) => shownSteps(steps, over).map((item) => item.state);
    expect(states(false, step('Images', 'done'), step('Migrate', 'running'))).toEqual(['done', 'running']);
    expect(states(false, step('Migrate', 'running'), step('Going back', 'running'))).toEqual(['failed', 'running']);
    expect(states(true, step('Migrate', 'running'))).toEqual(['failed']);
  });

  it('takes no free text from a server', () => {
    expect(progressSchema.safeParse({ state: 'failed', reason: 'psql: password for user admin' }).success).toBe(false);
    expect(progressSchema.safeParse({ state: 'running', step: 'x'.repeat(81) }).success).toBe(false);
    expect(progressSchema.safeParse({ state: 'failed', reason: 'health', code: 1 }).success).toBe(true);
  });

  it('needs the name of who approved when the customer is not asked', () => {
    const plan = { version: '1.6.0', startsAt: NOW, hours: 2 };
    expect(planInputSchema.safeParse(plan).success).toBe(true);
    expect(planInputSchema.safeParse({ ...plan, ask: false }).error?.issues[0].message).toBe('onprem.error.approvedBy');
    expect(planInputSchema.safeParse({ ...plan, ask: false, approvedBy: 'A. Person' }).success).toBe(true);
  });
});

describe('server reports', () => {
  it('keeps versions and health and drops everything else', () => {
    const parsed = reportSchema.parse({ tool: '1.0.0', version: 'v1.5.0', machine: 'ab'.repeat(16), services: [{ name: 'api', state: 'running', health: 'healthy' }, { name: 'job', state: 'exited', health: 'none', code: 0 }, { name: 'db', state: 'exited', health: 'none', code: 1 }], hostname: 'customer-host', logs: 'secret' });
    expect(parsed).not.toHaveProperty('hostname');
    expect(parsed).not.toHaveProperty('logs');
    expect(parsed.version).toBe('1.5.0');
    expect([undefined, false, true, 'yes'].map((answers) => factsOf(reportSchema.parse({ answers })).answers)).toEqual([null, false, true, null]);
    expect(troubled(factsOf(parsed).services).map((service) => service.name)).toEqual(['db']);
    expect(reportSchema.safeParse({ os: '<script>' }).success).toBe(false);
  });

  it('reads a report file carried by hand', () => {
    const file = { kind: 'onprem-report', installation: 'i1', server: 's1', at: '2026-12-23T10:00:00Z', version: '1.5.0' };
    expect(parseReportFile(JSON.stringify(file))).toMatchObject({ installation: 'i1', version: '1.5.0' });
    for (const kind of ['wizmoni-onprem-report', 'orders-onprem-report']) expect(parseReportFile(JSON.stringify({ ...file, kind })), kind).toMatchObject({ installation: 'i1' });
    for (const kind of ['other', 'report', '-onprem-report', 'onprem-setup']) expect(parseReportFile(JSON.stringify({ ...file, kind })), kind).toBeNull();
    expect(parseReportFile('nope')).toBeNull();
  });
});

describe('what needs attention', () => {
  const offer: Offer = { newest: null, target: null, next: null, path: [], fresh: null, blocked: null, behind: 0, security: null, deadline: null };
  const licence = { serial: 'LIC-1', state: 'active' as const, startsAt: NOW - DAY_MS, expiresAt: NOW + 300 * DAY_MS, updatesUntil: NOW + 300 * DAY_MS, servers: 2, machines: [] };
  const server = { name: 'app-1', connected: true, lastSeenAt: NOW - 60_000, version: '1.6.0', licence: 'LIC-1', machine: 'm1', machineChanged: false, troubled: 0, answers: null, remote: null };
  const input: AttentionInput = { access: 'connected', version: '1.6.0', withdrawn: false, support: 'current', offer, licence, withdrawnLicence: null, servers: [server], approval: null, failed: null };
  const keys = (rest: Partial<AttentionInput>) => attentionOf({ ...input, ...rest }, NOW).map((item) => item.key);

  it('is quiet when everything is in order', () => {
    expect(keys({})).toEqual([]);
  });

  it('puts what is worst first', () => {
    expect(keys({ licence: { ...licence, state: 'expired', expiresAt: NOW - DAY_MS }, offer: { ...offer, newest: '1.7.0', security: '1.6.1' }, servers: [{ ...server, lastSeenAt: NOW - 30 * 3_600_000 }] })).toEqual(['licenceExpired', 'security', 'silent']);
  });

  it('announces a version only when this customer can install it', () => {
    const waiting = { ...offer, newest: '1.8.0', target: '1.7.0', next: '1.6.1', path: ['1.6.1', '1.7.0'], behind: 3 };
    expect(attentionOf({ ...input, offer: waiting }, NOW)).toEqual([{ key: 'newVersion', tone: 'info', tab: 'upgrades', params: { version: '1.7.0' } }]);
    expect(keys({ licence: null, offer: { ...offer, newest: '1.8.0', behind: 3, blocked: 'licence' } })).toEqual(['noLicence']);
  });

  it('tells a withdrawn licence from one that never was', () => {
    expect(attentionOf({ ...input, licence: null, withdrawnLicence: 'LIC-1' }, NOW)).toEqual([{ key: 'licenceWithdrawn', tone: 'warn', tab: 'licence', params: { serial: 'LIC-1' } }]);
  });

  it('warns about servers beyond the licence and never more than warns', () => {
    const many = attentionOf({ ...input, servers: [server, { ...server, name: 'app-2' }, { ...server, name: 'app-3', machine: 'm3', machineChanged: true }], licence: { ...licence, machines: ['m1'] } }, NOW);
    expect(many.map((item) => [item.key, item.tone])).toEqual([['tooManyServers', 'warn'], ['machineNotCovered', 'warn'], ['machineChanged', 'warn']]);
  });

  it('asks to compare the code of a new remote access and says when one stops answering', () => {
    const found = attentionOf({ ...input, servers: [{ ...server, remote: 'waiting' }, { ...server, name: 'app-2', remote: 'away' }] }, NOW);
    expect(found).toEqual([
      { key: 'remoteConfirm', tone: 'warn', tab: 'remote', params: { servers: 'app-1' } },
      { key: 'remoteAway', tone: 'warn', tab: 'remote', params: { servers: 'app-2' } },
    ]);
  });

  it('counts services with problems, and names a health address without an answer only when no service explains it', () => {
    const found = attentionOf({ ...input, servers: [{ ...server, answers: true }, { ...server, name: 'app-2', answers: false }, { ...server, name: 'app-3', troubled: 2, answers: false }], licence: { ...licence, servers: 3 } }, NOW);
    expect(found).toEqual([
      { key: 'unhealthy', tone: 'warn', tab: 'servers', params: { servers: 'app-3', count: 2 } },
      { key: 'noAnswer', tone: 'warn', tab: 'servers', params: { servers: 'app-2' } },
    ]);
  });

  it('does not expect reports from a customer without access', () => {
    expect(keys({ access: 'offline', servers: [{ ...server, connected: false, lastSeenAt: NOW - 90 * DAY_MS, licence: null }] })).toEqual([]);
    expect(keys({ access: 'offline', servers: [] })).toEqual(['noServer']);
    expect(keys({ access: 'connected', servers: [] })).toEqual(['noServer']);
  });
});

describe('forms', () => {
  it('writes connection codes in groups and reads them back', () => {
    expect(formatCode('ABCDEFGH23456789')).toBe('ABCD-EFGH-2345-6789');
    expect(normaliseCode(' abcd-efgh 2345-6789 ')).toBe('ABCDEFGH23456789');
  });

  it('recognises a private key so that it is never stored', () => {
    expect(looksPrivate('-----BEGIN EC PRIVATE KEY-----')).toBe(true);
    expect(looksPrivate('-----BEGIN PUBLIC KEY-----')).toBe(false);
  });

  it('checks registry settings and installations', () => {
    expect(registrySchema.safeParse({ kind: 'gcp', host: 'europe-west1-docker.pkg.dev', account: 'puller@example-project.iam.gserviceaccount.com' }).success).toBe(true);
    expect(registrySchema.safeParse({ kind: 'gcp', host: 'europe-west1-docker.pkg.dev', account: 'me@example.com' }).error?.issues[0].message).toBe('products.error.registryAccount');
    expect(registrySchema.safeParse({ kind: 'login', host: 'https://x', username: 'u' }).error?.issues[0].message).toBe('products.error.registryHost');
    const ecr = { kind: 'aws', host: '111122223333.dkr.ecr.eu-central-1.amazonaws.com', account: 'arn:aws:iam::111122223333:role/image-reader' };
    expect(registrySchema.safeParse(ecr).success).toBe(true);
    expect(registrySchema.safeParse({ ...ecr, host: 'public.ecr.aws' }).error?.issues[0].message).toBe('products.error.registryEcr');
    expect(registrySchema.safeParse({ ...ecr, account: 'arn:aws:iam::111122223333:user/wizard' }).error?.issues[0].message).toBe('products.error.registryRole');
    expect(registrySchema.safeParse({ kind: 'azure', host: 'AcmeShop.azurecr.io' }).success).toBe(true);
    expect(registrySchema.safeParse({ kind: 'azure', host: 'acmeshop.azurecr.io.example.com' }).error?.issues[0].message).toBe('products.error.registryAcr');
    expect([ecr.host, '111122223333.dkr-ecr.us-east-1.on.aws', '111122223333.dkr.ecr-fips.us-gov-west-1.amazonaws.com', '111122223333.dkr.ecr.cn-north-1.amazonaws.com.cn', '111122223333.dkr.ecr.nowhere.amazonaws.com'].map(ecrRegion)).toEqual(['eu-central-1', 'us-east-1', 'us-gov-west-1', 'cn-north-1', null]);
    expect(installationSchema.safeParse({ productId: 'p', customer: 'Example', language: 'en', access: 'offline', mode: 'bundle', channel: 'stable', contacts: [{ email: 'nope' }] }).error?.issues[0].message).toBe('onprem.error.contactEmail');
  });
});
