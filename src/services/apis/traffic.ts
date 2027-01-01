import type { HttpTraffic } from '@/core/apis/derive';
import type { ApiConfig } from '@/core/resources/kinds';
import { AWS_TARGET_DEFAULT, AZURE_TARGET_DEFAULT } from '@/core/resources/kinds';
import { describeError } from '@/core/format/errors';
import { AWS_METRICS_TTL_MS } from '@/services/aws/metrics';
import { ecsTraffic, lambdaHttpTraffic } from '@/services/aws/traffic';
import { appServiceTraffic, containerAppTraffic } from '@/services/azure/traffic';
import { cloudRunTraffic } from '@/services/gcp/monitoring';
import { cachedFor } from '@/services/platforms/cached';

/** The platforms count requests per minute, so a reading is kept this long and collections in between reuse it. */
const TRAFFIC_TTL_MS = 55_000;

interface TrafficReader {
  key: string;
  ttlMs: number;
  read: () => Promise<HttpTraffic | null>;
}

function readerOf(config: ApiConfig, credentialId: string | null): TrafficReader | null {
  const aws = { ...AWS_TARGET_DEFAULT, ...config.aws };
  const azure = { ...AZURE_TARGET_DEFAULT, ...config.azure };
  const awsKey = [aws.region, aws.cluster, aws.name].join('|');
  const azureKey = [azure.subscription, azure.group, azure.name].join('|');
  switch (config.platform) {
    case 'cloud_run_service':
      return { key: [config.cloudRun.project, config.cloudRun.region, config.cloudRun.name].join('|'), ttlMs: TRAFFIC_TTL_MS, read: () => cloudRunTraffic(credentialId, config.cloudRun) };
    case 'aws_ecs':
      return { key: awsKey, ttlMs: AWS_METRICS_TTL_MS, read: () => ecsTraffic(credentialId, aws) };
    case 'aws_lambda':
      return { key: awsKey, ttlMs: AWS_METRICS_TTL_MS, read: () => lambdaHttpTraffic(credentialId, aws) };
    case 'azure_container_app':
      return { key: azureKey, ttlMs: TRAFFIC_TTL_MS, read: () => containerAppTraffic(credentialId, azure) };
    case 'azure_app_service':
      return { key: azureKey, ttlMs: TRAFFIC_TTL_MS, read: () => appServiceTraffic(credentialId, azure) };
    default:
      return null;
  }
}

/** Requests, errors and latency where the platform measures them; elsewhere nothing, with no error. */
export async function apiTraffic(resourceId: string, config: ApiConfig, credentialId: string | null): Promise<{ traffic: HttpTraffic | null; error: string | null }> {
  const reader = readerOf(config, credentialId);
  if (!reader) return { traffic: null, error: null };
  try {
    return { traffic: await cachedFor(`traffic:${resourceId}:${config.platform}:${credentialId ?? ''}:${reader.key}`, reader.ttlMs, reader.read), error: null };
  } catch (error) {
    return { traffic: null, error: describeError(error) };
  }
}
