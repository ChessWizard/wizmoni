import { WINDOW_POINTS, readDashboardWindow } from '@/core/dashboards/model';
import { retainedPlan } from '@/core/metrics/tiers';
import type { PeriodRead } from '@/services/dashboards/measures';
import { retentionSettings } from '@/services/settings/settings';

/** The period an address asks for with `from` and `to`: null when it names none, 'invalid' when the two make no window. */
export async function askedPeriod(params: URLSearchParams, now: number): Promise<PeriodRead | null | 'invalid'> {
  if (!params.has('from') && !params.has('to')) return null;
  const window = readDashboardWindow(params.get('from'), params.get('to'), now);
  return window ? { ...window, ...retainedPlan(window, WINDOW_POINTS, await retentionSettings(), now) } : 'invalid';
}
