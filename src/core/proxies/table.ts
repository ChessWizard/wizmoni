import type { StatusClass } from '../apis/derive';

export const CLASSES: readonly StatusClass[] = ['2xx', '3xx', '4xx', '5xx'];
export const latencyUnit = 'ms' as const;
