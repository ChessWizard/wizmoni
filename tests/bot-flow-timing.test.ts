import { describe, expect, it } from 'vitest';
import { timingLine } from '@/core/botflow/digest';
import type { FlowTiming } from '@/core/botflow/schedule';
import { closedOf, closedSaying, emptyTiming, flowTimingSchema, isTimed, opensAt, phaseOf, timingNow, timingOf } from '@/core/botflow/schedule';

const at = (text: string) => Date.parse(text);

function timing(extra: Partial<FlowTiming> = {}): FlowTiming {
  return flowTimingSchema.parse({ zone: 'Europe/Istanbul', ...extra });
}

const weekdays = { days: [1, 2, 3, 4, 5], from: '09:00', to: '18:00' };

describe('when a flow is open', () => {
  it('is always open without a schedule', () => {
    expect(timingNow(emptyTiming(), at('2027-01-04T10:00:00Z'))).toEqual({ state: 'open', until: null });
    expect(isTimed(emptyTiming())).toBe(false);
    expect(closedOf(emptyTiming(), at('2027-01-04T10:00:00Z'))).toBeNull();
  });

  it('starts and ends at the given moments', () => {
    const plan = timing({ from: '2027-01-04T06:00:00.000Z', until: '2027-01-10T21:00:00.000Z' });
    expect(timingNow(plan, at('2027-01-04T05:59:59Z'))).toEqual({ state: 'scheduled', until: at('2027-01-04T06:00:00Z') });
    expect(timingNow(plan, at('2027-01-04T06:00:00Z'))).toEqual({ state: 'open', until: at('2027-01-10T21:00:00Z') });
    expect(timingNow(plan, at('2027-01-10T21:00:00Z'))).toEqual({ state: 'ended', until: null });
    expect(opensAt(plan, at('2027-01-01T00:00:00Z'))).toBe(at('2027-01-04T06:00:00Z'));
    expect(opensAt(plan, at('2027-01-11T00:00:00Z'))).toBeNull();
  });

  it('keeps its hours in its own time zone', () => {
    const plan = timing({ windows: [weekdays] });
    expect(timingNow(plan, at('2027-01-04T05:59:00Z'))).toEqual({ state: 'resting', until: at('2027-01-04T06:00:00Z') });
    expect(timingNow(plan, at('2027-01-04T06:00:00Z'))).toEqual({ state: 'open', until: at('2027-01-04T15:00:00Z') });
    expect(timingNow(plan, at('2027-01-08T15:00:00Z'))).toEqual({ state: 'resting', until: at('2027-01-11T06:00:00Z') });
  });

  it('knows windows that run past midnight and whole days', () => {
    const night = timing({ windows: [{ days: [5], from: '22:00', to: '02:00' }] });
    expect(timingNow(night, at('2027-01-08T22:30:00Z'))).toEqual({ state: 'open', until: at('2027-01-08T23:00:00Z') });
    expect(timingNow(night, at('2027-01-08T23:00:00Z')).state).toBe('resting');
    const weekend = timing({ windows: [{ days: [6, 0], from: '00:00', to: '00:00' }] });
    expect(timingNow(weekend, at('2027-01-09T12:00:00Z'))).toEqual({ state: 'open', until: at('2027-01-10T21:00:00Z') });
    const always = timing({ windows: [{ days: [0, 1, 2, 3, 4, 5, 6], from: '00:00', to: '00:00' }] });
    expect(timingNow(always, at('2027-01-09T12:00:00Z'))).toEqual({ state: 'open', until: null });
  });

  it('follows the clock change of a time zone', () => {
    const plan = flowTimingSchema.parse({ zone: 'Europe/Berlin', windows: [{ days: [0, 1, 2, 3, 4, 5, 6], from: '09:00', to: '17:00' }] });
    expect(timingNow(plan, at('2027-03-27T12:00:00Z'))).toEqual({ state: 'open', until: at('2027-03-27T16:00:00Z') });
    expect(timingNow(plan, at('2027-03-28T12:00:00Z'))).toEqual({ state: 'open', until: at('2027-03-28T15:00:00Z') });
  });

  it('stays closed while it is paused and opens by itself afterwards', () => {
    const paused = timing({ windows: [weekdays], pause: { at: '2027-01-04T07:00:00.000Z', until: '2027-01-05T16:00:00.000Z', running: 'stop' } });
    expect(timingNow(paused, at('2027-01-04T08:00:00Z'))).toEqual({ state: 'paused', until: at('2027-01-05T16:00:00Z') });
    expect(opensAt(paused, at('2027-01-04T08:00:00Z'))).toBe(at('2027-01-06T06:00:00Z'));
    expect(closedOf(paused, at('2027-01-04T08:00:00Z'))).toMatchObject({ state: 'paused', stop: true });
    expect(closedOf(paused, at('2027-01-05T16:00:00Z'))).toMatchObject({ state: 'resting', stop: false });
    const open = timing({ pause: { at: '2027-01-04T07:00:00.000Z', until: null, running: 'finish' } });
    expect(timingNow(open, at('2028-01-01T00:00:00Z'))).toEqual({ state: 'paused', until: null });
    expect(opensAt(open, at('2028-01-01T00:00:00Z'))).toBeNull();
  });

  it('refuses a period that ends before it starts, days without hours and unknown zones', () => {
    const problem = (value: unknown) => flowTimingSchema.safeParse(value).error?.issues[0]?.message;
    expect(problem({ from: '2027-01-02T00:00:00Z', until: '2027-01-01T00:00:00Z' })).toBe('botflow.timing.error.order');
    expect(problem({ windows: [{ days: [], from: '09:00', to: '10:00' }] })).toBe('botflow.timing.error.days');
    expect(problem({ windows: [{ days: [1], from: '9', to: '10:00' }] })).toBe('botflow.timing.error.hours');
    expect(problem({ from: 'tomorrow' })).toBe('botflow.timing.error.date');
    expect(problem({ zone: 'Mars/Base' })).toBe('botflow.error.timeZone');
    expect(timingOf({ windows: 'often' })).toEqual(emptyTiming());
    expect(timingOf(null)).toEqual(emptyTiming());
  });

  it('puts the phase of a flow in one word', () => {
    const now = at('2027-01-04T10:00:00Z');
    const phase = (extra: object, plan = emptyTiming()) => phaseOf({ enabled: true, version: 1, timing: plan, ...extra }, now).phase;
    expect(phase({ version: 0 })).toBe('draft');
    expect(phase({ enabled: false })).toBe('off');
    expect(phase({})).toBe('live');
    expect(phase({}, timing({ until: '2027-01-01T00:00:00Z' }))).toBe('ended');
    expect(phase({}, timing({ from: '2027-02-01T00:00:00Z' }))).toBe('scheduled');
  });

  it('tells people when it opens again', () => {
    const plan = timing({ windows: [weekdays], closedText: 'Hi {{first_name}}, we are back {{opens|datetime|soon}}.' });
    const closed = closedOf(plan, at('2027-01-09T10:00:00Z'));
    expect(closed).not.toBeNull();
    const format = { locale: 'en-GB', timeZone: 'UTC' };
    expect(closedSaying(closed!, (name) => (name === 'first_name' ? 'Deniz' : undefined), format)).toBe('Hi Deniz, we are back 11/01/2027, 09:00.');
    const ended = closedOf({ ...plan, until: '2027-01-08T00:00:00Z' }, at('2027-01-09T10:00:00Z'));
    expect(closedSaying(ended!, () => undefined, format)).toBe('Hi , we are back soon.');
  });

  it('describes the schedule to Claude', () => {
    const now = at('2027-01-09T10:00:00Z');
    expect(timingLine({ enabled: true, version: 1, timing: emptyTiming() }, now)).toBe('');
    const plan = timing({ windows: [weekdays], until: '2027-02-01T21:00:00Z', closedText: 'We are closed.' });
    const line = timingLine({ enabled: true, version: 1, timing: plan }, now);
    expect(line).toContain('its next hours begin at 2027-01-11 09:00');
    expect(line).toContain('schedule (Europe/Istanbul): until 2027-02-02 00:00; Monday, Tuesday, Wednesday, Thursday, Friday 09:00-18:00');
    expect(line).toContain('says while closed: "We are closed."');
    expect(timingLine({ enabled: false, version: 1, timing: plan }, now)).not.toContain('closed right now');
    const paused = timing({ pause: { at: '2027-01-09T09:00:00Z', until: null, running: 'finish' } });
    expect(timingLine({ enabled: true, version: 1, timing: paused }, now)).toBe('paused until someone resumes it; has no message for the time it is closed');
    expect(timingLine({ enabled: true, version: 1, timing: timing({ until: '2027-01-08T00:00:00Z' }) }, now)).toContain('nobody can start it any more');
  });
});
