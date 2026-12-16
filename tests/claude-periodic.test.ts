import { describe, expect, it } from 'vitest';
import { assessmentSchema, expectedDay } from '@/core/claude/assessment';
import type { PeriodicAnalysis, PeriodicLast, PeriodicSettings } from '@/core/claude/periodic';
import {
  PERIODIC_DEFAULTS,
  budgetLeft,
  dayOf,
  fingerprint,
  isDue,
  nextRunAt,
  periodicInputSchema,
  periodicSettingsSchema,
  planPeriodicRuns,
  roughly,
  shouldNotify,
  startOfUtcDay,
} from '@/core/claude/periodic';
import { forecastDigest } from '@/core/claude/periodic-reports';
import type { ForecastDigestRow } from '@/core/claude/periodic-reports';
import { PERIODIC_PROCESS, PROCESS_GROUPS, baseScope, processEngine, projectClaudeSchema, resolveChoice } from '@/core/claude/processes';
import { assistantSettingsSchema } from '@/core/claude/scopes';

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 16, 12, 0, 0);

function settingsWith(patch: Partial<Record<PeriodicAnalysis, Partial<PeriodicSettings[PeriodicAnalysis]>>> = {}): PeriodicSettings {
  const base = periodicSettingsSchema.parse({});
  return {
    system: { ...base.system, enabled: true, ...patch.system },
    forecast: { ...base.forecast, enabled: true, ...patch.forecast },
    whatif: { ...base.whatif, enabled: true, ...patch.whatif },
  };
}

function never(): PeriodicLast {
  return { checkedAt: null, running: false };
}

describe('scheduled Claude analysis settings', () => {
  it('start from the defaults', () => {
    const settings = periodicSettingsSchema.parse({});
    expect(settings.system).toMatchObject({ enabled: false, everyHours: 24, effort: 'high', dailyLimit: 10, notifyRisk: 'high', skipUnchanged: true, projectIds: [], resourceIds: [] });
    expect(settings.forecast).toMatchObject({ enabled: false, everyHours: 12, dailyLimit: 20 });
    expect(settings.whatif).toMatchObject({ enabled: false, everyHours: 24, dailyLimit: 10 });
    expect(settings.system.model).toMatch(/^claude-/);
  });

  it('fall back to the defaults field by field when stored values are broken', () => {
    const settings = periodicSettingsSchema.parse({ system: { enabled: true, everyHours: 0, dailyLimit: 'many', effort: 'extreme', model: 'bad model!', projectIds: 'all' } });
    expect(settings.system).toMatchObject({ enabled: true, everyHours: PERIODIC_DEFAULTS.system.everyHours, dailyLimit: PERIODIC_DEFAULTS.system.dailyLimit, effort: 'high', projectIds: [] });
    expect(settings.system.model).toMatch(/^claude-/);
  });

  it('live in the assistant settings, also for settings saved before they existed', () => {
    const settings = assistantSettingsSchema.parse({});
    expect(settings.periodic.forecast.everyHours).toBe(12);
    const kept = assistantSettingsSchema.parse({ periodic: { whatif: { everyHours: 6 } } });
    expect(kept.periodic.whatif.everyHours).toBe(6);
    expect(kept.periodic.system.everyHours).toBe(24);
  });

  it('reject an edit with an invalid model with a readable key', () => {
    const value = { ...settingsWith(), system: { ...settingsWith().system, model: 'not a model' } };
    const parsed = periodicInputSchema.safeParse(value);
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.some((issue) => issue.message === 'claudeAnalyses.error.model')).toBe(true);
    expect(periodicInputSchema.safeParse(settingsWith()).success).toBe(true);
    expect(periodicInputSchema.safeParse({ ...settingsWith(), forecast: { ...settingsWith().forecast, everyHours: 0 } }).success).toBe(false);
  });

  it('run on the API with their own model and effort, which a project can override', () => {
    const settings = assistantSettingsSchema.parse({ periodic: { system: { model: 'claude-sonnet-5-5', effort: 'medium' } }, analysis: { engine: 'claude-code' } });
    expect(PERIODIC_PROCESS).toEqual({ system: 'systemReview', forecast: 'forecastReview', whatif: 'whatifReview' });
    expect(PROCESS_GROUPS.find((group) => group.key === 'planning')?.processes).toEqual(['systemReview', 'forecastReview', 'whatifReview']);
    expect(processEngine(settings, 'systemReview')).toBe('api');
    expect(processEngine(settings, 'forecastReview')).toBe('api');
    expect(baseScope(settings, 'systemReview')).toMatchObject({ model: 'claude-sonnet-5-5', effort: 'medium' });
    expect(resolveChoice(settings, null, 'systemReview')).toMatchObject({ model: 'claude-sonnet-5-5', effort: 'medium', modelFrom: 'global' });
    const project = projectClaudeSchema.parse({ processes: { systemReview: { model: 'claude-opus-5-5', effort: 'high' } } });
    expect(resolveChoice(settings, project, 'systemReview')).toMatchObject({ model: 'claude-opus-5-5', effort: 'high', modelFrom: 'project', effortFrom: 'project' });
  });
});

describe('when scheduled analyses run', () => {
  it('are due on the first run and after their interval', () => {
    expect(isDue(null, 24, NOW)).toBe(true);
    expect(isDue(NOW - 23 * HOUR, 24, NOW)).toBe(false);
    expect(isDue(NOW - 24 * HOUR, 24, NOW)).toBe(true);
    expect(nextRunAt(null, 12, NOW)).toBe(NOW);
    expect(nextRunAt(NOW - 2 * HOUR, 12, NOW)).toBe(NOW + 10 * HOUR);
    expect(nextRunAt(NOW - 30 * HOUR, 12, NOW)).toBe(NOW);
  });

  it('count the budget from midnight UTC and never go below zero', () => {
    expect(startOfUtcDay(NOW)).toBe(Date.UTC(2026, 11, 16));
    expect(budgetLeft(3, 10)).toBe(7);
    expect(budgetLeft(12, 10)).toBe(0);
  });

  it('start one project per analysis per tick, only where due, idle and in scope', () => {
    const settings = settingsWith({ whatif: { enabled: false } });
    const last = (analysis: PeriodicAnalysis, projectId: string): PeriodicLast => {
      if (analysis === 'system' && projectId === 'orders-api') return { checkedAt: NOW - HOUR, running: false };
      if (analysis === 'forecast' && projectId === 'orders-api') return { checkedAt: null, running: true };
      return never();
    };
    const runs = planPeriodicRuns({ settings, projectIds: ['orders-api', 'payments', 'fulfiller'], last, usedToday: { system: 0, forecast: 0, whatif: 0 }, now: NOW });
    expect(runs).toEqual([
      { analysis: 'system', projectId: 'payments' },
      { analysis: 'forecast', projectId: 'payments' },
    ]);
    const more = planPeriodicRuns({ settings, projectIds: ['orders-api', 'payments', 'fulfiller'], last, usedToday: { system: 0, forecast: 0, whatif: 0 }, now: NOW, perTick: 5 });
    expect(more.filter((run) => run.analysis === 'system').map((run) => run.projectId)).toEqual(['payments', 'fulfiller']);
  });

  it('stop at the daily limit', () => {
    const settings = settingsWith({ system: { dailyLimit: 2 }, forecast: { dailyLimit: 5 } });
    const runs = planPeriodicRuns({ settings, projectIds: ['orders-api', 'payments'], last: never, usedToday: { system: 2, forecast: 4, whatif: 0 }, now: NOW, perTick: 10 });
    expect(runs.filter((run) => run.analysis === 'system')).toEqual([]);
    expect(runs.filter((run) => run.analysis === 'forecast')).toEqual([{ analysis: 'forecast', projectId: 'orders-api' }]);
    expect(runs.filter((run) => run.analysis === 'whatif').map((run) => run.projectId)).toEqual(['orders-api', 'payments']);
  });

  it('keep to the chosen projects and skip turned-off analyses', () => {
    const settings = settingsWith({ system: { projectIds: ['fulfiller'] }, forecast: { enabled: false }, whatif: { enabled: false } });
    const runs = planPeriodicRuns({ settings, projectIds: ['orders-api', 'payments', 'fulfiller'], last: never, usedToday: { system: 0, forecast: 0, whatif: 0 }, now: NOW, perTick: 3 });
    expect(runs).toEqual([{ analysis: 'system', projectId: 'fulfiller' }]);
  });

  it('notify from the chosen risk, or never', () => {
    expect(shouldNotify('high', 'high')).toBe(true);
    expect(shouldNotify('critical', 'high')).toBe(true);
    expect(shouldNotify('medium', 'high')).toBe(false);
    expect(shouldNotify('critical', 'never')).toBe(false);
    expect(shouldNotify('low', 'low')).toBe(true);
  });
});

describe('telling whether anything changed', () => {
  it('fingerprints the same data the same way whatever the key order', () => {
    expect(fingerprint({ a: 1, b: [1, 2, { c: 'x' }] })).toBe(fingerprint({ b: [1, 2, { c: 'x' }], a: 1 }));
    expect(fingerprint({ a: 1, skipped: undefined })).toBe(fingerprint({ a: 1 }));
    expect(fingerprint({ a: 1 })).not.toBe(fingerprint({ a: 2 }));
    expect(fingerprint([1, 2])).not.toBe(fingerprint([2, 1]));
  });

  it('rounds figures so measurement noise is not a change', () => {
    expect(roughly(123_456, 2)).toBe(120_000);
    expect(roughly(0.004_56, 2)).toBe(0.0046);
    expect(roughly(-87, 1)).toBe(-90);
    expect(roughly(null)).toBeNull();
    expect(dayOf(NOW)).toBe('2026-12-16');
    expect(dayOf(null)).toBeNull();
  });

  it('keeps the forecast digest to the resources in scope and ignores moves within the same week', () => {
    const row = (patch: Partial<ForecastDigestRow>): ForecastDigestRow => ({
      id: 'r1|disk_pct',
      resourceId: 'r1',
      resourceName: 'orders-db',
      kind: 'postgres',
      key: 'disk_pct',
      unit: 'pct',
      current: 61.234,
      limit: 100,
      limitSource: 'const',
      target: 80,
      seasonality: 'none',
      confidence: 'high',
      error: 0.04,
      spanDays: 30,
      growthPerWeek: 1.2,
      growthPct: 0.02,
      toTarget: { expectedAt: Date.UTC(2027, 0, 20), earliestAt: null, already: false },
      toLimit: { expectedAt: Date.UTC(2027, 3, 5), earliestAt: Date.UTC(2027, 2, 1), already: false },
      status: 'ok',
      ...patch,
    });
    const input = { at: NOW, targetUtilization: 0.8, settings: { warnDays: 30, critDays: 7 }, rows: [row({}), row({ id: 'r2|cpu_pct', resourceId: 'r2', resourceName: 'payments' })], short: [] };
    const digest = forecastDigest(input, (id) => id === 'r1');
    expect(digest.rows).toBe(1);
    expect(JSON.stringify(digest.report)).not.toContain('payments');
    expect((digest.report.rows as { ref: string; limitAt: string }[])[0]).toMatchObject({ ref: 'r1|disk_pct', limitAt: '2027-04-05' });
    const later = forecastDigest({ ...input, rows: [row({ current: 61.3, toLimit: { expectedAt: Date.UTC(2027, 3, 5, 6), earliestAt: Date.UTC(2027, 2, 1), already: false } })] }, () => true);
    const first = forecastDigest({ ...input, rows: [row({})] }, () => true);
    expect(fingerprint(later.signature)).toBe(fingerprint(first.signature));
    const sooner = forecastDigest({ ...input, rows: [row({ toLimit: { expectedAt: Date.UTC(2027, 1, 1), earliestAt: null, already: false } })] }, () => true);
    expect(fingerprint(sooner.signature)).not.toBe(fingerprint(first.signature));
  });
});

describe('Claude assessment answers', () => {
  it('read an expected date only when Claude gave a real one', () => {
    const item = assessmentSchema.shape.items.element.parse({ ref: 'r1|disk_pct', title: 'Disk', detail: 'Fills in April.', risk: 'high', expectedAt: '2027-04-02', estimate: 'sooner', confidence: 'medium' });
    expect(expectedDay(item)).toBe(Date.UTC(2027, 3, 2));
    expect(expectedDay({ ...item, expectedAt: null })).toBeNull();
    expect(expectedDay({ ...item, expectedAt: 'soon' })).toBeNull();
  });
});
