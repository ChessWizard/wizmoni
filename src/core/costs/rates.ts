import type { CostRow } from './query';
import { addDays } from './query';

export const COST_SPLITS = ['equal', 'cpu', 'memory'] as const;
export type CostSplit = (typeof COST_SPLITS)[number];

export interface RateInput {
  id: string;
  name: string;
  monthly: number;
  currency: string;
  split: CostSplit;
  startsOn: string | null;
  endsOn: string | null;
  targets: { resourceId: string; name: string; kind: string; weight: number | null }[];
  account: string;
}

export const DAYS_PER_MONTH = 365 / 12;

export function dailyOf(monthly: number): number {
  return monthly / DAYS_PER_MONTH;
}

export function shares(targets: RateInput['targets'], split: CostSplit): number[] {
  if (!targets.length) return [];
  const weights = targets.map((target) => (split === 'equal' ? 1 : target.weight));
  if (weights.some((weight) => weight === null || !(weight > 0))) return targets.map(() => 1 / targets.length);
  const sum = (weights as number[]).reduce((total, weight) => total + weight, 0);
  return (weights as number[]).map((weight) => weight / sum);
}

export function rateRows(rate: RateInput, from: string, to: string, today: string): CostRow[] {
  const start = rate.startsOn && rate.startsOn > from ? rate.startsOn : from;
  const lastDay = [to, today, rate.endsOn ?? to].sort()[0];
  if (start > lastDay) return [];
  const daily = dailyOf(rate.monthly);
  const parts = shares(rate.targets, rate.split);
  const rows: CostRow[] = [];
  for (let day = start; day <= lastDay; day = addDays(day, 1)) {
    if (!rate.targets.length) {
      rows.push({ day, cost: daily, credits: 0, currency: rate.currency, resourceId: null, resourceName: rate.name, kind: null, service: rate.name, sku: rate.name, region: '', account: rate.account, source: rate.name, origin: 'rate' });
      continue;
    }
    rate.targets.forEach((target, index) => {
      rows.push({
        day,
        cost: daily * parts[index],
        credits: 0,
        currency: rate.currency,
        resourceId: target.resourceId,
        resourceName: target.name,
        kind: target.kind,
        service: rate.name,
        sku: rate.split === 'equal' ? rate.name : `${rate.name} · ${rate.split}`,
        region: '',
        account: rate.account,
        source: rate.name,
        origin: 'rate',
      });
    });
  }
  return rows;
}
