import type { z } from 'zod';

export function readLeniently<S extends z.ZodObject>(schema: S, value: unknown): z.output<S> {
  const whole = schema.safeParse(value ?? {});
  if (whole.success) return whole.data;
  const stored = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const kept: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(schema.shape as Record<string, z.ZodType>)) {
    const own = stored[key];
    if (own === undefined) continue;
    if (field.safeParse(own).success) kept[key] = own;
    else if (Array.isArray(own)) kept[key] = own.filter((item) => field.safeParse([item]).success);
  }
  const again = schema.safeParse(kept);
  return again.success ? again.data : schema.parse({});
}
