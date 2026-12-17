import { describe, expect, it } from 'vitest';
import { advanceEscalation, escalationPlan, escalationPolicySchema, readSteps as readEscalationSteps, startEscalation } from '@/core/incidents/escalation';
import { describeEvent, targetsText } from '@/core/incidents/events';
import { affectedBy, findingKind, neighborhood, pickIncident, probableRoot } from '@/core/incidents/grouping';
import type { ProjectGraph } from '@/core/incidents/grouping';
import { onCallAt, rotationShiftAt, scheduleSchema, scheduleViewOf, shiftsBetween } from '@/core/incidents/oncall';
import type { ScheduleView } from '@/core/incidents/oncall';
import { postmortemMarkdown, postmortemTemplate } from '@/core/incidents/postmortem';
import type { PostmortemLabels, PostmortemResult } from '@/core/incidents/postmortem';
import { matchingRunbooks, readMatch, runbookMatches, runbookSchema, stepProgress } from '@/core/incidents/runbooks';
import { INCIDENT_EVENT_KINDS, incidentSettingsSchema, readIncidentSettings } from '@/core/incidents/settings';
import { globMatch, maintenanceCovers, maintenanceSchema, maintenanceSpan, nextMaintenance, silenceMatches, silenceSchema, silenceMatchersSchema, subjectMatch } from '@/core/incidents/silence';
import type { MaintenanceSchedule, SilenceTarget } from '@/core/incidents/silence';
import { addCalendarDays, parseClock, parseDay, zonedDayKey, zonedInstant, zonedParts } from '@/core/time/zone';
import en from '@/shared/i18n/messages/en.json';

const EN = en as Record<string, string>;
const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

function issues(result: { success: boolean; error?: { issues: { message: string }[] } }): string[] {
  return result.success ? [] : (result.error?.issues.map((issue) => issue.message) ?? []);
}

describe('wall-clock time in a zone', () => {
  it('turns a local time into the instant, before and after a DST change', () => {
    expect(zonedInstant(2026, 3, 29, 9, 0, 'Europe/Istanbul')).toBe(Date.UTC(2026, 2, 29, 6, 0));
    expect(zonedInstant(2026, 3, 28, 9, 0, 'Europe/Berlin')).toBe(Date.UTC(2026, 2, 28, 8, 0));
    expect(zonedInstant(2026, 3, 29, 9, 0, 'Europe/Berlin')).toBe(Date.UTC(2026, 2, 29, 7, 0));
    expect(zonedInstant(2026, 10, 25, 9, 0, 'Europe/Berlin')).toBe(Date.UTC(2026, 9, 25, 8, 0));
  });

  it('moves a local time that does not exist past the gap', () => {
    const at = zonedInstant(2026, 3, 29, 2, 30, 'Europe/Berlin');
    const parts = zonedParts(at, 'Europe/Berlin');
    expect([parts.hour, parts.minute]).toEqual([3, 30]);
  });

  it('reads days, clocks and weekdays strictly', () => {
    expect(parseDay('2026-02-28')).toEqual({ year: 2026, month: 2, day: 28 });
    expect(parseDay('2026-02-30')).toBeNull();
    expect(parseDay('26-02-01')).toBeNull();
    expect(parseClock('09:05')).toEqual({ hour: 9, minute: 5 });
    expect(parseClock('24:00')).toBeNull();
    expect(parseClock('9:05')).toBeNull();
    expect(addCalendarDays({ year: 2026, month: 12, day: 30 }, 3)).toEqual({ year: 2027, month: 1, day: 2 });
    expect(zonedDayKey(Date.UTC(2026, 11, 31, 22, 30), 'Europe/Istanbul')).toBe('2027-01-01');
    expect(zonedParts(Date.UTC(2026, 11, 13, 12), 'UTC').weekday).toBe(0);
  });
});

const graph: ProjectGraph = {
  resources: [
    { id: 'api', clusterId: null },
    { id: 'redis', clusterId: null },
    { id: 'worker', clusterId: null },
    { id: 'nats', clusterId: null },
    { id: 'n1', clusterId: 'nats' },
    { id: 'n2', clusterId: 'nats' },
  ],
  edges: [
    { from: 'api', to: 'redis' },
    { from: 'worker', to: 'nats' },
    { from: 'api', to: 'nats' },
    { from: 'api', to: 'api' },
  ],
};

describe('grouping findings into incidents', () => {
  it('follows dependencies down and dependents up, never across to a sibling that only shares a dependency', () => {
    expect(neighborhood('n1', graph, 0)).toEqual(new Set(['n1']));
    expect(neighborhood('redis', graph, 1)).toEqual(new Set(['redis', 'api']));
    expect(neighborhood('redis', graph, 3)).toEqual(new Set(['redis', 'api']));
    expect(neighborhood('api', graph, 2)).toEqual(new Set(['api', 'redis', 'nats', 'n1', 'n2']));
    expect(neighborhood('n1', graph, 1)).toEqual(new Set(['n1', 'nats', 'n2']));
    expect(neighborhood('n1', graph, 2)).toEqual(new Set(['n1', 'nats', 'n2', 'worker', 'api']));
    expect(neighborhood('worker', graph, 4)).toEqual(new Set(['worker', 'nats', 'n1', 'n2']));
  });

  it('keeps forecasts and live symptoms in separate incidents', () => {
    const now = Date.UTC(2026, 11, 13, 12);
    const live = { id: 'live', resourceIds: ['api'], groupKeys: [], lastActivityAt: now, kinds: ['live' as const] };
    const declared = { id: 'declared', resourceIds: ['api'], groupKeys: [], lastActivityAt: now - MIN, kinds: [] };
    expect(findingKind('forecast.limit')).toBe('forecast');
    expect(findingKind('redis.memory.forecast')).toBe('forecast');
    expect(findingKind('api.latency.high')).toBe('live');
    expect(pickIncident({ resourceId: 'api', groupKey: null, related: new Set(['api']), candidates: [live], now, windowMs: 30 * MIN, kind: 'forecast' })).toBeNull();
    expect(pickIncident({ resourceId: 'api', groupKey: null, related: new Set(['api']), candidates: [live, declared], now, windowMs: 30 * MIN, kind: 'forecast' })).toBe('declared');
    expect(pickIncident({ resourceId: 'api', groupKey: null, related: new Set(['api']), candidates: [live], now, windowMs: 30 * MIN, kind: 'live' })).toBe('live');
  });

  it('joins a related incident with recent activity, preferring one on the same resource', () => {
    const now = Date.UTC(2026, 11, 13, 12);
    const related = neighborhood('redis', graph, 1);
    const window = 30 * MIN;
    const older = { id: 'older', resourceIds: ['redis', 'api'], groupKeys: [], lastActivityAt: now - 10 * MIN };
    const newer = { id: 'newer', resourceIds: ['api'], groupKeys: [], lastActivityAt: now - MIN };
    const elsewhere = { id: 'elsewhere', resourceIds: ['worker'], groupKeys: [], lastActivityAt: now };
    expect(pickIncident({ resourceId: 'redis', groupKey: null, related, candidates: [newer, older, elsewhere], now, windowMs: window })).toBe('older');
    expect(pickIncident({ resourceId: 'redis', groupKey: null, related, candidates: [newer, elsewhere], now, windowMs: window })).toBe('newer');
    expect(pickIncident({ resourceId: 'redis', groupKey: null, related, candidates: [newer], now, windowMs: 30_000 })).toBeNull();
    expect(pickIncident({ resourceId: null, groupKey: null, related: new Set(), candidates: [newer], now, windowMs: window })).toBeNull();
  });

  it('keeps one incident per group key, however old its last activity', () => {
    const now = Date.UTC(2026, 11, 13, 12);
    const cert = { id: 'cert', resourceIds: ['api'], groupKeys: ['cert:api.example.com'], lastActivityAt: now - 10 * DAY };
    const fresh = { id: 'fresh', resourceIds: ['api'], groupKeys: [], lastActivityAt: now };
    expect(pickIncident({ resourceId: 'api', groupKey: 'cert:api.example.com', related: new Set(['api']), candidates: [fresh, cert], now, windowMs: 30 * MIN })).toBe('cert');
  });

  it('names the member the others depend on as the probable root', () => {
    expect(probableRoot([], graph, {})).toBeNull();
    expect(probableRoot(['api'], graph, {})).toBe('api');
    expect(probableRoot(['api', 'redis'], graph, {})).toBe('redis');
    expect(probableRoot(['worker', 'nats', 'n1'], graph, {})).toBe('n1');
    expect(probableRoot(['redis', 'worker'], graph, { redis: 20, worker: 10 })).toBe('worker');
    expect(probableRoot(['api', 'redis'], graph, { api: 0, redis: 20 * MIN })).toBe('api');
    expect(probableRoot(['api', 'redis'], graph, { api: 0, redis: 4 * MIN })).toBe('redis');
  });

  it('lists everything downstream of the root', () => {
    expect(affectedBy('redis', graph)).toEqual(['api']);
    expect(new Set(affectedBy('n1', graph))).toEqual(new Set(['nats', 'worker', 'api']));
    expect(affectedBy('worker', graph)).toEqual([]);
  });
});

describe('escalation', () => {
  const steps = readEscalationSteps([
    { delayMin: 0, targets: [{ type: 'schedule', id: 's1' }] },
    { delayMin: 10, targets: [{ type: 'user', id: 'u2' }] },
  ]);
  const T0 = Date.UTC(2026, 11, 13, 3);

  it('pages each step after its delay, repeats after a gap and then stops', () => {
    let state = startEscalation(steps, T0);
    expect(state).toEqual({ step: 0, round: 0, nextAt: T0 });
    const paged: [number | null, number][] = [];
    let now = T0;
    for (let index = 0; index < 5 && state.nextAt !== null; index += 1) {
      now = state.nextAt;
      const result = advanceEscalation(steps, 1, state, now);
      paged.push([result.paged, state.round]);
      state = result.next;
    }
    expect(paged).toEqual([
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ]);
    expect(now).toBe(T0 + 25 * MIN);
    expect(state.nextAt).toBeNull();
    expect(advanceEscalation(steps, 1, state, now + HOUR).paged).toBeNull();
  });

  it('plans the same pages ahead of time', () => {
    expect(escalationPlan(steps, 1, T0).map((item) => [item.step, item.round, (item.at - T0) / MIN])).toEqual([
      [0, 0, 0],
      [1, 0, 10],
      [0, 1, 15],
      [1, 1, 25],
    ]);
    expect(escalationPlan(steps, 0, T0)).toHaveLength(2);
    expect(escalationPlan([], 3, T0)).toEqual([]);
  });

  it('rejects a policy without steps or a step without targets', () => {
    expect(issues(escalationPolicySchema.safeParse({ name: 'night', steps: [] }))).toEqual(['escalation.error.noSteps']);
    expect(issues(escalationPolicySchema.safeParse({ name: 'night', steps: [{ delayMin: 5, targets: [] }] }))).toEqual(['escalation.error.noTargets']);
    const parsed = escalationPolicySchema.parse({ name: 'night', steps: [{ delayMin: 5, targets: [{ type: 'user', id: 'u1' }] }] });
    expect([parsed.minSeverity, parsed.repeat, parsed.isDefault]).toEqual(['CRIT', 0, false]);
    expect(readEscalationSteps('nonsense')).toEqual([]);
  });
});

describe('on-call rotation', () => {
  const view: ScheduleView = {
    timeZone: 'Europe/Istanbul',
    rotation: { participants: ['ayse', 'burak', 'cem'], lengthDays: 7, handoff: '09:00', start: '2026-12-07' },
    overrides: [],
  };
  const handover = Date.UTC(2026, 11, 7, 6);

  it('hands over at the local time and wraps around the list', () => {
    expect(rotationShiftAt(view, handover)).toEqual({ userId: 'ayse', from: handover, to: handover + 7 * DAY, override: false });
    expect(rotationShiftAt(view, handover - MIN)).toEqual({ userId: 'cem', from: handover - 7 * DAY, to: handover, override: false });
    expect(rotationShiftAt(view, handover + 7 * DAY).userId).toBe('burak');
    expect(rotationShiftAt(view, handover + 21 * DAY).userId).toBe('ayse');
  });

  it('keeps the handover at the same local hour across a DST change', () => {
    const berlin: ScheduleView = { timeZone: 'Europe/Berlin', rotation: { participants: ['a', 'b'], lengthDays: 7, handoff: '09:00', start: '2026-03-23' }, overrides: [] };
    const shift = rotationShiftAt(berlin, Date.UTC(2026, 2, 30, 7, 30));
    expect(shift.userId).toBe('b');
    expect(shift.from).toBe(Date.UTC(2026, 2, 30, 7));
    expect(rotationShiftAt(berlin, Date.UTC(2026, 2, 30, 6, 30)).userId).toBe('a');
  });

  it('lets an override win, the newest one first', () => {
    const covered: ScheduleView = {
      ...view,
      overrides: [
        { userId: 'deniz', from: Date.UTC(2026, 11, 10), to: Date.UTC(2026, 11, 11) },
        { userId: 'emre', from: Date.UTC(2026, 11, 10, 6), to: Date.UTC(2026, 11, 10, 12) },
      ],
    };
    expect(onCallAt(covered, Date.UTC(2026, 11, 10, 3))).toMatchObject({ userId: 'deniz', override: true });
    expect(onCallAt(covered, Date.UTC(2026, 11, 10, 8))).toMatchObject({ userId: 'emre', override: true });
    expect(onCallAt(covered, Date.UTC(2026, 11, 11, 1))).toMatchObject({ userId: 'ayse', override: false });
  });

  it('lays out the shifts of a span, overrides cut in', () => {
    const covered: ScheduleView = { ...view, overrides: [{ userId: 'deniz', from: Date.UTC(2026, 11, 10), to: Date.UTC(2026, 11, 11) }] };
    expect(shiftsBetween(covered, handover, handover + 14 * DAY).map((shift) => [shift.userId, shift.override, shift.from, shift.to])).toEqual([
      ['ayse', false, handover, Date.UTC(2026, 11, 10)],
      ['deniz', true, Date.UTC(2026, 11, 10), Date.UTC(2026, 11, 11)],
      ['ayse', false, Date.UTC(2026, 11, 11), handover + 7 * DAY],
      ['burak', false, handover + 7 * DAY, handover + 14 * DAY],
    ]);
  });

  it('checks the schedule form with its own messages', () => {
    expect(issues(scheduleSchema.safeParse({ name: 'ops', timeZone: 'UTC', rotation: { participants: [], start: '2026-12-07' } }))).toEqual(['oncall.error.noParticipants']);
    expect(issues(scheduleSchema.safeParse({ name: 'ops', timeZone: 'UTC', rotation: { participants: ['a'], handoff: '9am', start: '2026-12-07' } }))).toEqual(['oncall.error.handoff']);
    expect(issues(scheduleSchema.safeParse({ name: 'ops', timeZone: 'Mars/Base', rotation: { participants: ['a'], start: '2026-12-07' } }))).toEqual(['form.error.timeZone']);
    expect(scheduleViewOf({ timeZone: 'UTC', rotation: {}, overrides: [] })).toBeNull();
    expect(scheduleViewOf({ timeZone: 'UTC', rotation: view.rotation, overrides: 'broken' })?.overrides).toEqual([]);
  });
});

describe('silences and maintenance windows', () => {
  const target: SilenceTarget = { resourceId: 'r1', ruleKey: 'redis.memory.high', subject: 'stream ORDERS-1', severity: 'WARN', incidentId: 'i1', findingId: 'f1' };
  const matchers = (value: object) => silenceMatchersSchema.parse(value);

  it('matches only when every filled-in filter matches', () => {
    expect(globMatch('redis.*', 'redis.memory.high')).toBe(true);
    expect(globMatch('redis.*', 'nats.slow')).toBe(false);
    expect(globMatch('redis.memory.high', 'redis.memory.high')).toBe(true);
    expect(silenceMatches(matchers({ resourceIds: ['r1'], ruleKeys: ['redis.*'], maxSeverity: 'WARN' }), target)).toBe(true);
    expect(silenceMatches(matchers({ resourceIds: ['r1'], ruleKeys: ['redis.*'], maxSeverity: 'WARN' }), { ...target, severity: 'CRIT' })).toBe(false);
    expect(silenceMatches(matchers({ resourceIds: ['r2'] }), target)).toBe(false);
    expect(silenceMatches(matchers({ incidentId: 'i1' }), target)).toBe(true);
    expect(silenceMatches(matchers({ incidentId: 'i1' }), { ...target, incidentId: null })).toBe(false);
    expect(silenceMatches(matchers({}), target)).toBe(false);
  });

  it('reads the subject as text it contains, or as a pattern with *', () => {
    expect(subjectMatch('orders', 'stream ORDERS-1')).toBe(true);
    expect(subjectMatch('orders-*', 'orders-2')).toBe(true);
    expect(subjectMatch('orders-*', 'stream orders-2')).toBe(false);
    expect(silenceMatches(matchers({ subject: 'orders' }), target)).toBe(true);
  });

  it('refuses a silence that matches nothing', () => {
    expect(issues(silenceSchema.safeParse({ matchers: {}, endsAt: Date.UTC(2026, 11, 14) }))).toEqual(['silence.error.noMatcher']);
  });

  it('covers a one-off window, end excluded', () => {
    const once: MaintenanceSchedule = { type: 'once', startsAt: Date.UTC(2026, 11, 13, 1), endsAt: Date.UTC(2026, 11, 13, 2) };
    expect(maintenanceSpan(once, Date.UTC(2026, 11, 13, 1, 30))).toEqual({ from: once.startsAt, to: once.endsAt });
    expect(maintenanceSpan(once, once.endsAt)).toBeNull();
    expect(nextMaintenance(once, Date.UTC(2026, 11, 12))).toEqual({ from: once.startsAt, to: once.endsAt });
    expect(nextMaintenance(once, Date.UTC(2026, 11, 14))).toBeNull();
    expect(issues(maintenanceSchema.safeParse({ name: 'x', schedule: { type: 'once', startsAt: 10, endsAt: 5 } }))).toEqual(['maintenance.error.order']);
  });

  it('opens a recurring window at its cron time in its zone', () => {
    const weekly: MaintenanceSchedule = { type: 'recurring', cron: '0 3 * * 0', durationMin: 60, timeZone: 'Europe/Istanbul' };
    const start = Date.UTC(2026, 11, 13, 0);
    expect(maintenanceSpan(weekly, start)).toEqual({ from: start, to: start + HOUR });
    expect(maintenanceSpan(weekly, start + 30 * MIN)).toEqual({ from: start, to: start + HOUR });
    expect(maintenanceSpan(weekly, start + HOUR)).toBeNull();
    expect(nextMaintenance(weekly, start + 2 * HOUR)).toEqual({ from: start + 7 * DAY, to: start + 7 * DAY + HOUR });
    expect(issues(maintenanceSchema.safeParse({ name: 'x', schedule: { type: 'recurring', cron: 'every sunday', durationMin: 60 } }))).toEqual(['maintenance.error.cron']);
  });

  it('applies a window only while it is on, and only to its resources', () => {
    const schedule: MaintenanceSchedule = { type: 'once', startsAt: 0, endsAt: 10 * HOUR };
    expect(maintenanceCovers({ resourceIds: [], schedule, enabled: true }, 'any', HOUR)).not.toBeNull();
    expect(maintenanceCovers({ resourceIds: ['r1'], schedule, enabled: true }, 'r2', HOUR)).toBeNull();
    expect(maintenanceCovers({ resourceIds: ['r1'], schedule, enabled: true }, null, HOUR)).toBeNull();
    expect(maintenanceCovers({ resourceIds: [], schedule, enabled: false }, 'r1', HOUR)).toBeNull();
  });
});

describe('runbooks', () => {
  const subject = { ruleKey: 'redis.memory.high', resourceId: 'r1', kind: 'redis', severity: 'CRIT' as const };

  it('match a finding on every filter they set', () => {
    expect(runbookMatches(readMatch({ ruleKeys: ['redis.*'], kinds: ['redis'], minSeverity: 'WARN' }), subject)).toBe(true);
    expect(runbookMatches(readMatch({ minSeverity: 'CRIT' }), { ...subject, severity: 'WARN' })).toBe(false);
    expect(runbookMatches(readMatch({ kinds: ['nats'] }), subject)).toBe(false);
    expect(runbookMatches(readMatch({ resourceIds: ['r1'] }), { ...subject, resourceId: null })).toBe(false);
    expect(runbookMatches(readMatch(undefined), subject)).toBe(true);
  });

  it('come most specific first', () => {
    const books = [
      { name: 'general', match: readMatch({}) },
      { name: 'redis kind', match: readMatch({ kinds: ['redis'] }) },
      { name: 'redis family', match: readMatch({ ruleKeys: ['redis.*'] }) },
      { name: 'exact', match: readMatch({ ruleKeys: ['redis.memory.high'] }) },
      { name: 'nats', match: readMatch({ ruleKeys: ['nats.*'] }) },
    ];
    expect(matchingRunbooks(books, [subject]).map((book) => book.name)).toEqual(['exact', 'redis family', 'redis kind', 'general']);
  });

  it('remember the last tick of each step', () => {
    const progress = stepProgress([
      { kind: 'runbook.step', detail: { runbookId: 'rb', stepId: 's1', done: false }, at: 30, userId: 'u2' },
      { kind: 'runbook.step', detail: { runbookId: 'rb', stepId: 's1', done: true }, at: 10, userId: 'u1' },
      { kind: 'runbook.step', detail: { runbookId: 'rb', stepId: 's2', done: true }, at: 20, userId: 'u1' },
      { kind: 'note', detail: { runbookId: 'rb', stepId: 's3' }, at: 40, userId: 'u1' },
    ]);
    expect(progress.get('rb:s1')).toEqual({ done: false, at: 30, userId: 'u2' });
    expect(progress.get('rb:s2')?.done).toBe(true);
    expect(progress.has('rb:s3')).toBe(false);
  });

  it('explain a broken step in the form', () => {
    const base = { name: 'Redis memory', match: {} };
    expect(issues(runbookSchema.safeParse({ ...base, steps: [{ id: 'a', title: 'Open', action: { type: 'link', url: 'not a url' } }] }))).toEqual(['runbook.error.url']);
    expect(issues(runbookSchema.safeParse({ ...base, steps: [{ id: 'a', title: 'Run', action: { type: 'flow', flowId: '' } }] }))).toEqual(['runbook.error.flow']);
    expect(issues(runbookSchema.safeParse({ ...base, steps: [{ id: 'a', title: ' ' }] }))).toEqual(['runbook.error.stepTitle']);
    expect(runbookSchema.parse({ ...base, steps: [{ id: 'a', title: 'Look' }] }).steps[0].action).toEqual({ type: 'none' });
  });
});

describe('incident settings', () => {
  it('fall back to the defaults when the stored value is missing or broken', () => {
    const defaults = incidentSettingsSchema.parse({});
    expect(defaults).toMatchObject({ enabled: true, minSeverity: 'WARN', hops: 2, notifyPer: 'incident', autoPostmortem: 'crit' });
    expect(readIncidentSettings(null)).toEqual(defaults);
    expect(readIncidentSettings({ hops: 9 })).toEqual(defaults);
    expect(readIncidentSettings({ hops: 1, settleMin: 0 })).toMatchObject({ hops: 1, settleMin: 0 });
  });
});

const labels: PostmortemLabels = {
  summary: 'Summary',
  impact: 'Impact',
  detection: 'Detection',
  trigger: 'Trigger',
  rootCause: 'Root cause',
  resolution: 'Resolution',
  timeline: 'Timeline',
  contributing: 'Contributing factors',
  wentWell: 'What went well',
  wentWrong: 'What went wrong',
  actionItems: 'Action items',
  lessons: 'Lessons learned',
  kind: { prevent: 'prevent', detect: 'detect', mitigate: 'mitigate', process: 'process' },
  priority: { high: 'high', medium: 'medium', low: 'low' },
  none: 'None',
  fill: 'To be written',
  severity: 'Severity',
  started: 'Started',
  resolved: 'Resolved',
  ongoing: 'still open',
  duration: 'Duration',
};

describe('postmortems', () => {
  it('render the draft with the facts, sections and action items as checkboxes', () => {
    const result: PostmortemResult = {
      title: 'Redis ran out of memory',
      summary: 'Writes failed for 12 minutes.',
      impact: 'Checkout errors for some customers.',
      detection: 'redis.memory.high fired.',
      trigger: 'A batch import.',
      rootCause: 'No maxmemory policy.',
      resolution: 'Raised the limit.',
      timeline: [{ at: '2026-12-13 03:00 UTC', event: 'Incident opened' }],
      contributing: [],
      wentWell: ['Paging worked'],
      wentWrong: [],
      actionItems: [{ title: 'Set maxmemory-policy', kind: 'prevent', priority: 'high', detail: 'allkeys-lru on the cache' }],
      lessons: [],
    };
    const markdown = postmortemMarkdown(result, labels, { severity: 'Critical', startedAt: '2026-12-13 03:00 UTC', resolvedAt: '2026-12-13 03:12 UTC', duration: '12 min' });
    expect(markdown.startsWith('# Redis ran out of memory\n\n- **Severity:** Critical\n- **Started:** 2026-12-13 03:00 UTC\n- **Resolved:** 2026-12-13 03:12 UTC\n- **Duration:** 12 min')).toBe(true);
    expect(markdown).toContain('## What went well\n\n- Paging worked');
    expect(markdown).toContain('## Contributing factors\n\n_None_');
    expect(markdown).toContain('- [ ] **Set maxmemory-policy** (prevent · high): allkeys-lru on the cache');
  });

  it('start a template from the timeline with blanks to fill in', () => {
    const markdown = postmortemTemplate(
      { title: '#7 Redis memory', severity: 'Warning', startedAt: '2026-12-13 03:00 UTC', resolvedAt: null, duration: null, timeline: [{ at: '2026-12-13 03:00 UTC', event: 'Incident opened' }] },
      labels,
    );
    expect(markdown).toContain('- **Resolved:** still open');
    expect(markdown).not.toContain('**Duration:**');
    expect(markdown).toContain('## Summary\n\n_To be written_');
    expect(markdown).toContain('- **2026-12-13 03:00 UTC** Incident opened');
  });
});

describe('the incident timeline', () => {
  it('lists who was paged and how', () => {
    expect(targetsText([{ name: 'Ayşe', via: ['email', 'push'] }, { name: 'Burak', onCall: 'Primary', via: [], error: 'no-route' }])).toBe('Ayşe · email+push, Burak (Primary) ⚠');
    expect(targetsText('broken')).toBe('');
  });

  it('describes each kind of event with a message that exists', () => {
    const samples: [string, Record<string, unknown>][] = [
      ['created', { origin: 'auto', subject: 'used_memory', severity: 'CRIT', ruleKey: 'redis.memory.high' }],
      ['created', { origin: 'manual', title: 'Checkout down' }],
      ['finding.joined', { subject: 's', severity: 'WARN' }],
      ['finding.resolved', { subject: 's' }],
      ['finding.removed', { subject: 's', reason: 'resolvedWhileActive' }],
      ['severity', { auto: true, severity: 'CRIT' }],
      ['severity', { locked: false }],
      ['severity', { from: 'WARN', to: 'CRIT', locked: true }],
      ['status', { from: 'OPEN', to: 'ACKNOWLEDGED', reason: 'link' }],
      ['owner', { ownerId: 'u1', name: 'Ayşe' }],
      ['owner', { ownerId: null }],
      ['title', { title: 'New', summary: 'text' }],
      ['note', { text: 'checked' }],
      ['note', { auto: 'allFindingsResolved' }],
      ['escalation.paged', { policy: 'Night', step: 1, round: 1, targets: [] }],
      ['escalation.paged', { manual: true, targets: [] }],
      ['escalation.exhausted', { policy: 'Night', steps: 2, rounds: 1 }],
      ['escalation.policy', { name: 'Night' }],
      ['escalation.policy', { choice: 'default' }],
      ['escalation.policy', { choice: 'off' }],
      ['visibility', { public: true, publicTitle: 'Delays' }],
      ['visibility', { public: false }],
      ['runbook.step', { done: true, runbook: 'Redis', step: 'Check memory' }],
      ['runbook.step', { done: false, runbook: 'Redis', step: 'Check memory' }],
      ['flow.run', { flow: 'scale', outcome: 'DRY_RUN' }],
      ['analysis', {}],
      ...(['drafted', 'failed', 'template', 'finalized', 'edited'].map((state) => ['postmortem', { state }]) as [string, Record<string, unknown>][]),
      ['update', { text: 'Fix deployed', status: 'monitoring' }],
      ['update', { text: 'Looking' }],
      ['merged', { into: 4 }],
      ['merged', { from: 5 }],
      ['silenced', { silenceId: 's1', minutes: 60, reason: 'known' }],
      ['silenced', { by: 'maintenance:w1' }],
      ['deploy', { name: 'api-00042', resource: 'api' }],
      ['finding.archived', { subject: 'orders-api' }],
      ['archived', { mode: '24h' }],
      ['archived', { mode: 'escalates' }],
      ['unarchived', { reason: 'expired' }],
      ['unarchived', { reason: 'escalated' }],
    ];
    const kinds = new Set(samples.map(([kind]) => kind));
    expect(INCIDENT_EVENT_KINDS.filter((kind) => !kinds.has(kind))).toEqual([]);
    for (const [kind, detail] of samples) {
      const described = describeEvent(kind, detail);
      expect(EN[described.key], `${kind} → ${described.key}`).toBeTypeOf('string');
      for (const ref of Object.values(described.refs)) expect(EN[ref], `${kind} → ${ref}`).toBeTypeOf('string');
    }
  });

  it('keeps the note text and the reasons for a status change', () => {
    expect(describeEvent('note', { text: 'checked the pool' }).text).toBe('checked the pool');
    expect(describeEvent('status', { from: 'MONITORING', to: 'RESOLVED', reason: 'auto' }).refs).toEqual({ from: 'incident.status.MONITORING', to: 'incident.status.RESOLVED', reason: 'incident.reason.auto' });
    expect(describeEvent('silenced', { by: 'deploy:api' }).refs.hold).toBe('incident.hold.deploy');
  });
});
