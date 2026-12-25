import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ConsoleAnswer } from '@/services/remote/agent';
import { consoleResult, consoleTiming, startConsole } from '@/services/remote/console';

const answer: ConsoleAnswer = { stdout: 'ok', stderr: '', code: 0, cut: false, late: false };
const later = (ms: number, end: () => ConsoleAnswer) => new Promise<ConsoleAnswer>((resolve, reject) => setTimeout(() => { try { resolve(end()); } catch (error) { reject(error as Error); } }, ms));
const patience = consoleTiming.answerMs;

beforeAll(() => {
  consoleTiming.answerMs = 25;
});

afterAll(() => {
  consoleTiming.answerMs = patience;
});

describe('a command in the console of a customer server', () => {
  it('is answered at once when it ends quickly', async () => {
    expect(await startConsole('p1', 'u1', Promise.resolve(answer))).toEqual(answer);
  });

  it('is asked for again while it runs, only by the person who started it', async () => {
    const first = await startConsole('p1', 'u1', later(60, () => answer));
    expect(first).toEqual({ run: expect.stringMatching(/^[a-f0-9]{24}$/) });
    const id = 'run' in first ? first.run : '';
    await expect(consoleResult('p1', 'u2', id)).rejects.toMatchObject({ key: 'remote.error.lost' });
    await expect(consoleResult('p2', 'u1', id)).rejects.toMatchObject({ key: 'remote.error.lost' });
    let outcome = await consoleResult('p1', 'u1', id);
    while ('run' in outcome) outcome = await consoleResult('p1', 'u1', id);
    expect(outcome).toEqual(answer);
    await expect(consoleResult('p1', 'u1', id)).rejects.toMatchObject({ key: 'remote.error.lost' });
  });

  it('passes a failure on, whenever it comes', async () => {
    const fail = () => {
      throw new Error('refused');
    };
    await expect(startConsole('p1', 'u1', later(1, fail))).rejects.toThrow('refused');
    const first = await startConsole('p1', 'u1', later(40, fail));
    const id = 'run' in first ? first.run : '';
    await expect(consoleResult('p1', 'u1', id)).rejects.toThrow('refused');
  });
});
