export interface History<T> {
  past: T[];
  present: T;
  future: T[];
  mark: string | null;
}

export const HISTORY_LIMIT = 80;

export function historyOf<T>(value: T): History<T> {
  return { past: [], present: value, future: [], mark: null };
}

export function commit<T>(history: History<T>, next: T, mark: string | null = null, limit = HISTORY_LIMIT): History<T> {
  if (next === history.present) return history;
  if (mark && mark === history.mark) return { ...history, present: next, future: [] };
  return { past: [...history.past, history.present].slice(-limit), present: next, future: [], mark };
}

export function undo<T>(history: History<T>): History<T> {
  if (!history.past.length) return history;
  return { past: history.past.slice(0, -1), present: history.past[history.past.length - 1], future: [history.present, ...history.future], mark: null };
}

export function redo<T>(history: History<T>): History<T> {
  if (!history.future.length) return history;
  return { past: [...history.past, history.present], present: history.future[0], future: history.future.slice(1), mark: null };
}
