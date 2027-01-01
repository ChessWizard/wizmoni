import { describe, expect, it } from 'vitest';
import type { CheckAct, Checking } from '@/core/sdk/checking';
import { chaptersOf, checkingAfter, countOf, isOver, missedOf, newChecking, ownerOf, resultsOf, secondsLeft, tellsAhead } from '@/core/sdk/checking';
import type { LabChapter, LabCheck } from '@/core/sdk/protocol';

const word = (en: string) => ({ en, tr: `${en} (tr)` });
const LAYOUTS: LabChapter = { name: word('Layouts'), about: word('How it stands'), checks: [{ name: word('Corner') }, { name: word('Side'), about: word('Takes the whole side') }] };
const TALK: LabChapter = { name: word('Talk'), checks: [{ name: word('Answer') }] };
const result = (name: string, ok = true, group = 'Layouts'): LabCheck => ({ group: word(group), name: word(name), ok, ms: 5, ...(ok ? {} : { detail: 'It did not come.' }) });
type Act = CheckAct extends infer One ? (One extends CheckAct ? Omit<One, 'at'> : never) : never;
const after = (state: Checking, ...acts: [number, Act][]) => acts.reduce((now, [at, act]) => checkingAfter(now, { ...act, at } as CheckAct), state);
const told = (product = 0): Act => ({ type: 'told', product, count: 3, chapters: [LAYOUTS, TALK] });
const statesOf = (state: Checking) => chaptersOf(state, 'en').map(({ name, steps, done, failed }) => `${name} ${done}/${failed} ${steps.map((step) => step.state).join(' ')}`);

describe('a version that checks itself in front of somebody', () => {
  it('is followed chapter by chapter, with everything that is still to come', () => {
    const begun = after(newChecking(1), [0, { type: 'begin' }], [0, told()]);
    expect(countOf(begun)).toBe(3);
    expect(statesOf(begun)).toEqual(['Layouts 0/0 waiting waiting', 'Talk 0/0 waiting']);
    const trying = after(begun, [10, { type: 'trying', product: 0, index: 0 }]);
    expect(statesOf(trying)[0]).toBe('Layouts 0/0 running waiting');
    const failed = after(trying, [20, { type: 'checked', product: 0, index: 0, check: result('Corner', false) }]);
    expect(failed.current).toBe(0);
    expect(chaptersOf(failed, 'tr')[0]).toMatchObject({ name: 'Layouts (tr)', about: 'How it stands (tr)', failed: 1, steps: [{ name: 'Corner (tr)', about: '', detail: 'It did not come.', state: 'failed' }, { about: 'Takes the whole side (tr)', state: 'waiting' }] });
    const over = after(failed, [30, { type: 'trying', product: 0, index: 1 }], [40, { type: 'end' }]);
    expect([over.current, over.isRunning]).toEqual([null, false]);
  });

  it('is shown a chapter once more without losing what is known of the others', () => {
    const all = after(newChecking(1), [0, { type: 'begin' }], [0, told()], ...['Corner', 'Side', 'Answer'].map((name, index): [number, Act] => [index, { type: 'checked', product: 0, index, check: result(name, name !== 'Side') }]), [9, { type: 'end' }]);
    const again = after(all, [100, { type: 'begin', only: [0, 1] }], [101, told()], [102, { type: 'trying', product: 0, index: 0 }]);
    expect(statesOf(again)).toEqual(['Layouts 0/0 running waiting', 'Talk 1/0 ok']);
    expect(countOf(again)).toBe(3);
    const done = after(again, [110, { type: 'checked', product: 0, index: 0, check: result('Corner') }], [120, { type: 'checked', product: 0, index: 1, check: result('Side') }], [121, { type: 'end' }]);
    expect(resultsOf(done).map(({ ok }) => ok)).toEqual([true, true, true]);
    expect(done.took).toBe(21);
  });

  it('counts the time without the pauses, and says how long it still takes at the speed that is set', () => {
    const begun = after(newChecking(1), [0, { type: 'begin' }], [0, { type: 'told', product: 0, count: 20, chapters: [] }]);
    expect(secondsLeft(begun)).toBe(64);
    expect(secondsLeft(after(begun, [0, { type: 'pace', speed: 2 }]))).toBe(32);
    const five = after(begun, ...Array.from({ length: 5 }, (_, index): [number, Act] => [(index + 1) * 4_000, { type: 'checked', product: 0, index, check: result(String(index)) }]));
    expect(secondsLeft(five)).toBe(52);
    const paused = after(five, [20_000, { type: 'pause', isPaused: true }], [90_000, { type: 'pause', isPaused: false }]);
    expect(paused.took).toBe(20_000);
    expect(secondsLeft(paused)).toBe(52);
    const faster = after(paused, [90_000, { type: 'pace', speed: 2 }], [92_000, { type: 'checked', product: 0, index: 5, check: result('5') }]);
    expect(faster.took).toBe(22_000);
    expect(secondsLeft(faster)).toBe(24);
    const hurried = after(faster, [92_000, { type: 'pause', isPaused: true }], [93_000, { type: 'pace', speed: null }]);
    expect([secondsLeft(hurried), hurried.isPaused]).toEqual([null, false]);
  });

  it('never passes for whole when it broke off, and can go on with the rest', () => {
    expect(isOver(newChecking(1))).toBe(false);
    const cut = after(newChecking(1), [5, { type: 'begin' }], [6, told()], [7, { type: 'checked', product: 0, index: 0, check: result('Corner') }], [8, { type: 'trying', product: 0, index: 1 }]);
    expect(isOver(cut)).toBe(false);
    const over = after(cut, [9, { type: 'end' }]);
    expect([isOver(over), tellsAhead(over), missedOf(over)]).toEqual([true, true, [1, 2]]);
    const rest = after(over, [20, { type: 'begin', only: missedOf(over) }], [21, told()], [22, { type: 'checked', product: 0, index: 1, check: result('Side') }], [23, { type: 'checked', product: 0, index: 2, check: result('Answer') }], [24, { type: 'end' }]);
    expect([missedOf(rest), resultsOf(rest).length]).toEqual([[], 3]);
    const nothing = after(newChecking(1), [5, { type: 'begin' }], [6, { type: 'end' }]);
    expect([isOver(nothing), resultsOf(nothing), tellsAhead(nothing)]).toEqual([true, [], false]);
  });

  it('may have several products, whose checks follow each other', () => {
    const both = after(newChecking(1), [0, { type: 'begin' }], [0, told(0)], [1, { type: 'checked', product: 0, index: 2, check: result('Answer') }], [2, told(1)], [3, { type: 'trying', product: 1, index: 1 }]);
    expect(countOf(both)).toBe(6);
    expect(both.current).toBe(4);
    expect([0, 2, 3, 5].map((index) => ownerOf(both, index))).toEqual([{ product: 0, index: 0 }, { product: 0, index: 2 }, { product: 1, index: 0 }, { product: 1, index: 2 }]);
    expect(statesOf(both)).toEqual(['Layouts 0/0 waiting waiting', 'Talk 1/0 ok', 'Layouts 0/0 waiting running', 'Talk 0/0 waiting']);
  });

  it('may be a version that says only afterwards what it has checked', () => {
    const old = after(newChecking(1), [0, { type: 'begin' }], [0, { type: 'told', product: 0, count: 3, chapters: [] }], [1, { type: 'checked', product: 0, check: result('Corner') }], [2, { type: 'checked', product: 0, check: result('Side', false) }], [3, { type: 'checked', product: 0, check: result('Answer', true, 'Talk') }]);
    expect(statesOf(old)).toEqual(['Layouts 2/1 ok failed', 'Talk 1/0 ok']);
  });
});
