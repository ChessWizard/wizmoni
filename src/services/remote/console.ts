import { randomBytes } from 'node:crypto';
import { OnpremError } from '@/services/onprem/errors';
import type { ConsoleAnswer } from './agent';

export const consoleTiming = { answerMs: 20_000, keepMs: 5 * 60_000 };

export type ConsoleOutcome = ConsoleAnswer | { run: string };

interface Run {
  projectId: string;
  userId: string;
  work: Promise<ConsoleAnswer>;
}

const runs: Map<string, Run> = ((globalThis as { __wizmoniConsoleRuns?: Map<string, Run> }).__wizmoniConsoleRuns ??= new Map());

export async function consoleResult(projectId: string, userId: string, id: string): Promise<ConsoleOutcome> {
  const run = runs.get(id);
  if (!run || run.projectId !== projectId || run.userId !== userId) throw new OnpremError('remote.error.lost');
  let timer: NodeJS.Timeout | undefined;
  try {
    const outcome = await Promise.race([
      run.work,
      new Promise<ConsoleOutcome>((resolve) => {
        timer = setTimeout(() => resolve({ run: id }), consoleTiming.answerMs);
      }),
    ]);
    if (!('run' in outcome)) runs.delete(id);
    return outcome;
  } catch (error) {
    runs.delete(id);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export function startConsole(projectId: string, userId: string, work: Promise<ConsoleAnswer>): Promise<ConsoleOutcome> {
  const id = randomBytes(12).toString('hex');
  runs.set(id, { projectId, userId, work });
  const forget = () => setTimeout(() => runs.delete(id), consoleTiming.keepMs).unref();
  work.then(forget, forget);
  return consoleResult(projectId, userId, id);
}
