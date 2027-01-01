import type { EngineFile, KeptFile } from '../files/claude';
import { fileTokens, keptFiles } from '../files/claude';
import { firstFitting, historyRoom, limitsOf, tokensAbout } from './limits';

export interface Turn {
  role: 'user' | 'assistant';
  content: string;
  files?: readonly EngineFile[];
}

export function fittingTurns<T extends Turn>(turns: readonly T[], options: { model: string; asked: number; files: readonly EngineFile[] }): T[] {
  const limits = limitsOf(options.model);
  const room = historyRoom(limits, tokensAbout(options.asked) + options.files.reduce((sum, file) => sum + fileTokens(file), 0));
  let first = firstFitting(
    turns.map((turn) => tokensAbout(turn.content.length)),
    room,
  );
  if (first) while (first < turns.length && turns[first].role !== 'user') first += 1;
  const rows = turns.slice(first);
  if (!rows.some((turn) => turn.files?.length)) return rows;
  const byTurn = new Map(rows.map((turn, index) => [String(index), (turn.files ?? []).map((file, place): KeptFile => ({ ...file, id: `${index}.${place}` }))]));
  const spoken = rows.reduce((sum, turn) => sum + tokensAbout(turn.content.length), 0);
  const kept = keptFiles(byTurn, [...byTurn.keys()].reverse(), options.files, { limits, tokens: Math.max(0, room - spoken) });
  return rows.map((turn, index) => {
    if (!turn.files?.length) return turn;
    const files = turn.files.filter((_, place) => kept.has(`${index}.${place}`));
    return { ...turn, files: files.length ? files : undefined };
  });
}
