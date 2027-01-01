/**
 * Environment variables are where secrets live, so wherever wizmoni shows or stores a
 * platform's definition their values are replaced and only the names stay. An entry that
 * points elsewhere (a Secret Manager reference, a `valueFrom`) holds no value and is kept.
 */
export const MASKED = '•••';

const LISTS: readonly string[] = ['env', 'Env', 'environment'];
const MAPS: readonly string[] = ['environment', 'Environment'];

function maskMap(value: object): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, item && typeof item === 'object' ? maskMap(item as object) : MASKED]));
}

export function maskEnv<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => maskEnv(item)) as T;
  if (!value || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
    if (LISTS.includes(key) && Array.isArray(inner)) {
      out[key] = inner.map((item) => {
        if (typeof item === 'string') return `${item.split('=')[0]}=${MASKED}`;
        const entry = item as { value?: unknown } | null;
        return entry && typeof entry === 'object' && entry.value !== undefined ? { ...entry, value: MASKED } : item;
      });
    } else if (MAPS.includes(key) && inner && typeof inner === 'object') out[key] = maskMap(inner);
    else out[key] = maskEnv(inner);
  }
  return out as T;
}
