import { describe, expect, it } from 'vitest';
import {
  DAY_MS,
  checkSignal,
  componentLevel,
  dayBars,
  escapeXml,
  nextComponentId,
  periodUptime,
  publicStatusOf,
  readComponents,
  resourceSignal,
  sloSignal,
  slugFrom,
  statusPageInputSchema,
  uptimeLevel,
  worstLevel,
} from '@/core/status/model';

const component = { id: 'c1', name: 'API', description: '', group: 'Core', source: { type: 'check', id: 'k1' }, automatic: true };

describe('status page settings', () => {
  it('validate the address, title, periods and components', () => {
    const ok = statusPageInputSchema.parse({ enabled: true, slug: ' Acme-Status ', title: 'Acme', description: '', components: [component], uptimeDays: 90, historyDays: 14 });
    expect(ok).toMatchObject({ slug: 'acme-status', description: null, noindex: true });
    const issue = (patch: Record<string, unknown>) =>
      statusPageInputSchema.safeParse({ enabled: true, slug: 'acme', title: 'Acme', components: [component], uptimeDays: 90, historyDays: 14, ...patch }).error?.issues[0].message;
    expect(issue({ slug: 'ab' })).toBe('statusPage.error.slug');
    expect(issue({ slug: '-acme' })).toBe('statusPage.error.slug');
    expect(issue({ slug: 'acme-' })).toBe('statusPage.error.slug');
    expect(issue({ slug: 'a'.repeat(49) })).toBe('statusPage.error.slug');
    expect(issue({ title: '' })).toBe('statusPage.error.title');
    expect(issue({ uptimeDays: 45 })).toBe('statusPage.error.days');
    expect(issue({ historyDays: 365 })).toBe('statusPage.error.days');
    expect(issue({ components: [] })).toBe('statusPage.error.noComponents');
    expect(issue({ components: [component, component] })).toBe('statusPage.error.duplicate');
    expect(issue({ components: [{ ...component, name: ' ' }] })).toBe('statusPage.error.componentName');
    expect(issue({ enabled: false, components: [] })).toBeUndefined();
  });

  it('derive a slug and the next component id', () => {
    expect(slugFrom('Ödeme Ağ Geçidi')).toBe('odeme-ag-gecidi');
    expect(slugFrom('  ')).toBe('status-page');
    expect(slugFrom('Q')).toBe('q-page');
    expect(slugFrom('x'.repeat(80))).toHaveLength(48);
    expect(nextComponentId([{ id: 'c2' }, { id: 'c9' }, { id: 'api' }])).toBe('c10');
    expect(readComponents([component, { ...component }, { id: 'c2', name: '' }, 'x'])).toHaveLength(1);
  });
});

describe('status levels', () => {
  it('rank levels and read live signals', () => {
    expect(worstLevel([])).toBe('operational');
    expect(worstLevel(['degraded', 'maintenance', 'partial'])).toBe('partial');
    expect(checkSignal({ enabled: true, lastOk: false, failures: 1, failAfter: 3 })).toBe('degraded');
    expect(checkSignal({ enabled: true, lastOk: false, failures: 3, failAfter: 3 })).toBe('down');
    expect(checkSignal({ enabled: true, lastOk: null, failures: 0, failAfter: 1 })).toBe('unknown');
    expect(checkSignal({ enabled: false, lastOk: false, failures: 9, failAfter: 1 })).toBe('unknown');
    expect(sloSignal({ enabled: true, total: 100, remaining: -0.1, firing: [] })).toBe('partial');
    expect(sloSignal({ enabled: true, total: 100, remaining: 0.5, firing: ['fast'] })).toBe('degraded');
    expect(sloSignal({ enabled: true, total: 0, remaining: null, firing: [] })).toBe('unknown');
    expect(resourceSignal({ enabled: true, status: 'DOWN' })).toBe('down');
    expect(resourceSignal({ enabled: true, status: 'UNKNOWN' })).toBe('unknown');
  });

  it('let declared incidents win, then maintenance, then live signals when automatic', () => {
    expect(componentLevel({ live: 'up', automatic: true, incidents: ['WARN'], maintenance: true })).toBe('partial');
    expect(componentLevel({ live: 'down', automatic: true, incidents: ['INFO', 'CRIT'], maintenance: false })).toBe('major');
    expect(componentLevel({ live: 'down', automatic: true, incidents: [], maintenance: true })).toBe('maintenance');
    expect(componentLevel({ live: 'down', automatic: true, incidents: [], maintenance: false })).toBe('major');
    expect(componentLevel({ live: 'down', automatic: false, incidents: [], maintenance: false })).toBe('operational');
    expect(componentLevel({ live: 'unknown', automatic: true, incidents: [], maintenance: false })).toBe('operational');
  });

  it('turn a day of uptime into a level against the target', () => {
    expect(uptimeLevel(null)).toBeNull();
    expect(uptimeLevel(1)).toBe('operational');
    expect(uptimeLevel(0.999)).toBe('operational');
    expect(uptimeLevel(0.995)).toBe('degraded');
    expect(uptimeLevel(0.97)).toBe('partial');
    expect(uptimeLevel(0.9)).toBe('major');
    expect(uptimeLevel(0.995, 0.99)).toBe('operational');
  });

  it('build one bar per UTC day with uptime and the incidents that touched it', () => {
    const end = Date.UTC(2026, 11, 13, 15, 0, 0);
    const uptime = new Map([
      ['2026-12-11', 1],
      ['2026-12-12', 0.9],
    ]);
    const incidents = [{ from: Date.UTC(2026, 11, 13, 9), to: null, severity: 'WARN' as const }];
    const bars = dayBars({ days: 4, end, uptime, incidents, assumeUp: false });
    expect(bars.map((bar) => bar.day)).toEqual(['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13']);
    expect(bars.map((bar) => bar.level)).toEqual([null, 'operational', 'major', 'partial']);
    expect(bars.map((bar) => bar.incidents)).toEqual([0, 0, 0, 1]);
    expect(periodUptime(bars)).toBeCloseTo(0.95);
    const assumed = dayBars({ days: 2, end, uptime: new Map(), incidents: [], assumeUp: true });
    expect(assumed.map((bar) => bar.level)).toEqual(['operational', 'operational']);
    expect(periodUptime(assumed)).toBeNull();
    const spanning = dayBars({ days: 3, end, uptime: new Map(), incidents: [{ from: end - 2 * DAY_MS, to: end - DAY_MS, severity: 'CRIT' }], assumeUp: true });
    expect(spanning.map((bar) => bar.level)).toEqual(['major', 'major', 'operational']);
  });

  it('map incidents to the public vocabulary and escape feed text', () => {
    expect(publicStatusOf({ status: 'OPEN', lastUpdateStatus: null })).toBe('investigating');
    expect(publicStatusOf({ status: 'ACKNOWLEDGED', lastUpdateStatus: null })).toBe('identified');
    expect(publicStatusOf({ status: 'OPEN', lastUpdateStatus: 'monitoring' })).toBe('monitoring');
    expect(publicStatusOf({ status: 'MONITORING', lastUpdateStatus: 'resolved' })).toBe('monitoring');
    expect(publicStatusOf({ status: 'RESOLVED', lastUpdateStatus: 'investigating' })).toBe('resolved');
    expect(escapeXml(`<a href="x">Tom & 'Jerry'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;Tom &amp; &apos;Jerry&apos;&lt;/a&gt;');
  });
});
