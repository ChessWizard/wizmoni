/**
 * Kubernetes and Cloud Run size CPU and memory with quantity strings: `500m`, `2`, `512Mi`,
 * `1G`. These turn them into numbers, so usage can be divided by a limit.
 */
const CPU_SUFFIX: Record<string, number> = { n: 1e-9, u: 1e-6, m: 1e-3, '': 1 };
const MEMORY_SUFFIX: Record<string, number> = {
  '': 1,
  k: 1e3,
  M: 1e6,
  G: 1e9,
  T: 1e12,
  P: 1e15,
  Ki: 1024,
  Mi: 1024 ** 2,
  Gi: 1024 ** 3,
  Ti: 1024 ** 4,
  Pi: 1024 ** 5,
};

/** Cores, from `250m`, `1.5` or `100000n`; null when it is not a CPU quantity. */
export function cpuCores(quantity: string | null | undefined): number | null {
  const match = /^\s*([0-9]*\.?[0-9]+)(n|u|m)?\s*$/.exec(quantity ?? '');
  if (!match) return null;
  return Number(match[1]) * CPU_SUFFIX[match[2] ?? ''];
}

/** Bytes, from `512Mi`, `1G`, `129e6` or a plain number; null when it is not a memory quantity. */
export function memoryBytes(quantity: string | null | undefined): number | null {
  const text = (quantity ?? '').trim();
  const exponent = /^([0-9]*\.?[0-9]+)[eE]([0-9]+)$/.exec(text);
  if (exponent) return Number(exponent[1]) * 10 ** Number(exponent[2]);
  const match = /^([0-9]*\.?[0-9]+)(Ki|Mi|Gi|Ti|Pi|k|M|G|T|P)?$/.exec(text);
  if (!match) return null;
  return Number(match[1]) * MEMORY_SUFFIX[match[2] ?? ''];
}

/** Whether two sizes are the same, however they are written: `1000m` is `1`, `2048Mi` is `2Gi`. */
export function sameShape(one: { cpu?: string | null; memory?: string | null }, other: { cpu?: string | null; memory?: string | null }): boolean {
  const cores = [cpuCores(one.cpu), cpuCores(other.cpu)];
  const bytes = [memoryBytes(one.memory), memoryBytes(other.memory)];
  if (cores[0] === null || cores[1] === null || bytes[0] === null || bytes[1] === null) return false;
  return Math.abs(cores[0] - cores[1]) < 1e-6 && Math.abs(bytes[0] - bytes[1]) < 1;
}

/** A size a person typed for a resize: CPU as cores or millicores, memory with a binary unit. */
export function validShape(shape: { cpu: string; memory: string }): boolean {
  const cores = cpuCores(shape.cpu);
  const bytes = memoryBytes(shape.memory);
  return cores !== null && cores > 0 && bytes !== null && bytes >= 64 * 1024 ** 2;
}
