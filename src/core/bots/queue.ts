const holder = globalThis as unknown as { __wizmoniQueues?: Map<string, Promise<void>> };
const queues = (holder.__wizmoniQueues ??= new Map<string, Promise<void>>());

export function inOrder(key: string, task: () => Promise<void>): Promise<void> {
  const run = (queues.get(key) ?? Promise.resolve()).then(task);
  const tail = run.catch(() => undefined);
  queues.set(key, tail);
  void tail.then(() => {
    if (queues.get(key) === tail) queues.delete(key);
  });
  return run;
}

export function queuedKeys(): number {
  return queues.size;
}
