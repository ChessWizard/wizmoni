import type { TrafficPoint } from '@/core/apis/cloud-traffic';
import { classTraffic } from '@/core/apis/cloud-traffic';
import type { HttpTraffic } from '@/core/apis/derive';
import type { AzureTarget } from '@/core/azure/places';
import { azureId, azureSiteId } from '@/core/azure/places';
import type { AzureLine, AzureMetric } from './metrics';
import { azureSeries } from './metrics';

const WINDOW_MS = 8 * 60_000;

function range() {
  const to = Date.now();
  return { from: to - WINDOW_MS, to, interval: 'PT1M' as const };
}

/** A minute without a request is written as nothing at all, or as a zero: only the ones with a value count. */
function measured(line: AzureLine | undefined): TrafficPoint[] {
  return (line?.points ?? []).filter((point) => point.value > 0);
}

export async function containerAppTraffic(credentialId: string | null, target: AzureTarget): Promise<HttpTraffic> {
  const found = await azureSeries(
    credentialId,
    azureId('containerApp', target),
    { requests: { name: 'Requests', stat: 'total', filter: "statusCodeCategory eq '*'" }, latency: { name: 'ResponseTime', stat: 'average' } },
    range(),
  );
  const byClass = Object.fromEntries(found.requests.flatMap((line) => (line.labels.statuscodecategory ? [[line.labels.statuscodecategory.toLowerCase(), line.points] as const] : [])));
  return classTraffic('container_app', { ...byClass, mean: measured(found.latency[0]) }, Date.now(), 1);
}

export async function appServiceTraffic(credentialId: string | null, target: AzureTarget): Promise<HttpTraffic> {
  const count = (name: string): AzureMetric => ({ name, stat: 'total' });
  const found = await azureSeries(credentialId, azureSiteId(target), { '2xx': count('Http2xx'), '3xx': count('Http3xx'), '4xx': count('Http4xx'), '5xx': count('Http5xx'), latency: { name: 'HttpResponseTime', stat: 'average' } }, range());
  const points = (name: '2xx' | '3xx' | '4xx' | '5xx') => found[name][0]?.points ?? [];
  return classTraffic('app_service', { '2xx': points('2xx'), '3xx': points('3xx'), '4xx': points('4xx'), '5xx': points('5xx'), mean: measured(found.latency[0]) }, Date.now(), 1000);
}
