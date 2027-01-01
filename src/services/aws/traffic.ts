import type { HttpTraffic } from '@/core/apis/derive';
import { balancerTraffic, lambdaTraffic } from '@/core/apis/cloud-traffic';
import type { AwsTarget } from '@/core/resources/kinds';
import { balancerOf } from './balancers';
import { ecsService, placeOf } from './ecs';
import { lambdaDims } from './lambda';
import type { AwsMetric } from './metrics';
import { awsSeries } from './metrics';

const WINDOW_MS = 8 * 60_000;

function window(): { from: number; to: number; periodSec: number } {
  const to = Date.now();
  return { from: to - WINDOW_MS, to, periodSec: 60 };
}

const PERCENTILES = { p50: 'p50', p95: 'p95', p99: 'p99', mean: 'Average' } as const;

/** Requests of an ECS service, counted by the Application Load Balancer in front of it; without one nobody counts them. */
export async function ecsTraffic(credentialId: string | null, target: AwsTarget): Promise<HttpTraffic | null> {
  const place = placeOf(credentialId, target);
  const group = (await ecsService(place, target)).loadBalancers?.find((item) => item.targetGroupArn)?.targetGroupArn;
  const balancer = group ? await balancerOf(place, group) : null;
  if (balancer?.type !== 'application') return null;
  const dims = { LoadBalancer: balancer.metricName, TargetGroup: balancer.targetGroup };
  const metric = (name: string, stat = 'Sum', over: Record<string, string> = dims): AwsMetric => ({ namespace: 'AWS/ApplicationELB', name, stat, dims: over });
  const series = await awsSeries(
    place,
    {
      '2xx': metric('HTTPCode_Target_2XX_Count'),
      '3xx': metric('HTTPCode_Target_3XX_Count'),
      '4xx': metric('HTTPCode_Target_4XX_Count'),
      '5xx': metric('HTTPCode_Target_5XX_Count'),
      balancer: balancer.shared ? metric('TargetConnectionErrorCount') : metric('HTTPCode_ELB_5XX_Count', 'Sum', { LoadBalancer: balancer.metricName }),
      ...Object.fromEntries(Object.entries(PERCENTILES).map(([key, stat]) => [key, metric('TargetResponseTime', stat)])),
    },
    window(),
  );
  return balancerTraffic(series, Date.now());
}

export async function lambdaHttpTraffic(credentialId: string | null, target: AwsTarget): Promise<HttpTraffic> {
  const dims = lambdaDims(target);
  const metric = (name: string, stat = 'Sum'): AwsMetric => ({ namespace: 'AWS/Lambda', name, stat, dims });
  const series = await awsSeries(
    placeOf(credentialId, target),
    { calls: metric('Invocations'), errors: metric('Errors'), throttles: metric('Throttles'), ...Object.fromEntries(Object.entries(PERCENTILES).map(([key, stat]) => [key, metric('Duration', stat)])) },
    window(),
  );
  return lambdaTraffic(series, Date.now());
}
