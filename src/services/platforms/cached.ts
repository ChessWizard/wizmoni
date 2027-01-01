interface Held {
  until: number;
  value: Promise<unknown>;
}

const store = globalThis as typeof globalThis & { __wizmoniCloudReads?: Map<string, Held> };
const held = store.__wizmoniCloudReads ?? new Map<string, Held>();
store.__wizmoniCloudReads = held;
const MOST = 2_000;

/** One reading shared by everyone who asks within `ttlMs`, also while it is on its way; a failed one is forgotten at once. */
export function cachedFor<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const known = held.get(key);
  if (known && known.until > now) return known.value as Promise<T>;
  if (held.size >= MOST) for (const [name, entry] of held) if (entry.until <= now || held.size >= MOST) held.delete(name);
  const value = load();
  held.set(key, { until: now + ttlMs, value });
  value.catch(() => {
    if (held.get(key)?.value === value) held.delete(key);
  });
  return value;
}

export function forgetReads(prefix = ''): void {
  for (const key of [...held.keys()]) if (key.startsWith(prefix)) held.delete(key);
}
