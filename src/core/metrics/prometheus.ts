export interface PromSample {
  name: string;
  labels: Record<string, string>;
  value: number;
}

const LINE = /^([A-Za-z_:][\w:.]*)(?:\{(.*)\})?\s+(\S+)(?:\s+-?\d+)?$/;
const LABEL = /([A-Za-z_][\w.]*)="((?:[^"\\]|\\.)*)"/g;

function valueOf(text: string): number {
  if (/^[+-]?inf$/i.test(text)) return text.startsWith('-') ? -Infinity : Infinity;
  return Number(text);
}

export function parsePrometheus(text: string, wanted?: (name: string) => boolean): PromSample[] {
  const out: PromSample[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const match = LINE.exec(line);
    if (!match) continue;
    if (wanted && !wanted(match[1])) continue;
    const value = valueOf(match[3]);
    if (Number.isNaN(value)) continue;
    const labels: Record<string, string> = {};
    if (match[2]) for (const label of match[2].matchAll(LABEL)) labels[label[1]] = label[2].replace(/\\(["\\n])/g, (_all, char: string) => (char === 'n' ? '\n' : char));
    out.push({ name: match[1], labels, value });
  }
  return out;
}

export type PromWhere = (labels: Record<string, string>) => boolean;

export function promSum(samples: readonly PromSample[], name: string | readonly string[], where?: PromWhere): number | null {
  const names = typeof name === 'string' ? [name] : name;
  let total: number | null = null;
  for (const sample of samples) if (names.includes(sample.name) && (!where || where(sample.labels)) && Number.isFinite(sample.value)) total = (total ?? 0) + sample.value;
  return total;
}

export function promMax(samples: readonly PromSample[], name: string | readonly string[], where?: PromWhere): number | null {
  const names = typeof name === 'string' ? [name] : name;
  let best: number | null = null;
  for (const sample of samples) if (names.includes(sample.name) && (!where || where(sample.labels)) && Number.isFinite(sample.value)) best = best === null ? sample.value : Math.max(best, sample.value);
  return best;
}

export function promGroup(samples: readonly PromSample[], name: string | readonly string[], label: string): Map<string, number> {
  const names = typeof name === 'string' ? [name] : name;
  const out = new Map<string, number>();
  for (const sample of samples) {
    if (!names.includes(sample.name) || !Number.isFinite(sample.value)) continue;
    const key = sample.labels[label] ?? '';
    out.set(key, (out.get(key) ?? 0) + sample.value);
  }
  return out;
}

export function promBuckets(samples: readonly PromSample[], name: string, where?: PromWhere): Record<string, number> {
  const out: Record<string, number> = {};
  for (const sample of samples) {
    if (sample.name !== `${name}_bucket` || (where && !where(sample.labels))) continue;
    const bound = sample.labels.le ?? '+Inf';
    out[bound] = (out[bound] ?? 0) + sample.value;
  }
  return out;
}

export function bucketQuantile(now: Record<string, number>, before: Record<string, number> | null, fraction: number): number | null {
  const steps = Object.entries(now)
    .map(([bound, count]) => ({ bound: /inf/i.test(bound) ? Infinity : Number(bound), count: Math.max(0, count - (before?.[bound] ?? 0)) }))
    .filter((step) => !Number.isNaN(step.bound))
    .sort((a, b) => a.bound - b.bound);
  const total = steps.at(-1)?.count ?? 0;
  if (!total) return null;
  const rank = fraction * total;
  let below = 0;
  let floor = 0;
  for (const step of steps) {
    if (step.count >= rank) {
      if (step.bound === Infinity) return floor || null;
      const inside = step.count - below;
      return inside > 0 ? floor + (step.bound - floor) * ((rank - below) / inside) : step.bound;
    }
    below = step.count;
    floor = step.bound;
  }
  return floor || null;
}
