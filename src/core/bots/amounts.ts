export const EXACT_TO = 100_000;

export interface Amount {
  count: number;
  about: boolean;
}

export const NOTHING: Amount = { count: 0, about: false };

interface PlanRow {
  'QUERY PLAN'?: { Plan?: { 'Plan Rows'?: number } }[] | string;
}

export function plannedRows([row]: readonly PlanRow[]): number {
  const plan = row?.['QUERY PLAN'];
  const [top] = typeof plan === 'string' ? (JSON.parse(plan) as { Plan?: { 'Plan Rows'?: number } }[]) : (plan ?? []);
  return top?.Plan?.['Plan Rows'] ?? 0;
}

export function aboutAmount(expected: number, counted = EXACT_TO): Amount {
  const count = Math.max(counted, Number(expected.toPrecision(3)));
  return { count, about: true };
}

export function sumOf(amounts: readonly Amount[]): Amount {
  const count = amounts.reduce((sum, item) => sum + item.count, 0);
  return amounts.some((item) => item.about) ? aboutAmount(count, 0) : { count, about: false };
}
