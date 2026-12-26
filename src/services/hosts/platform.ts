import type { ServerHostConfig, WorkerSecret } from '@/core/resources/kinds';
import type { PlatformInfo } from '@/core/workers/derive';
import { platformInfo } from '@/services/platforms/workers';

const NO_CLOUD_RUN = { project: '', region: '', name: '' };

export async function hostPlatform(config: ServerHostConfig, credentialId: string | null, secret: WorkerSecret): Promise<PlatformInfo | null> {
  if (config.host !== 'docker' && config.host !== 'kubernetes') return null;
  if (config.host === 'docker' && !config.docker.container && !config.docker.composeService) return null;
  if (config.host === 'kubernetes' && !config.kubernetes.name) return null;
  return platformInfo({ platform: config.host, cloudRun: NO_CLOUD_RUN, kubernetes: config.kubernetes, docker: config.docker }, credentialId, { kubeToken: secret.kubeToken, kubeKey: secret.kubeKey, dockerKey: secret.dockerKey });
}
