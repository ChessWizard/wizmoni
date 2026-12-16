import type { CodeHost } from '@/core/delivery/model';
import { codeHostOf } from '@/core/delivery/model';
import { argoProvider } from './argocd';
import { cloudBuildProvider } from './cloudbuild';
import { gitHubProvider } from './github';
import { gitLabProvider } from './gitlab';
import type { DeliveryProvider } from './types';

const PROVIDERS: Record<CodeHost, DeliveryProvider> = {
  github: gitHubProvider,
  gitlab: gitLabProvider,
  cloudbuild: cloudBuildProvider,
  argocd: argoProvider,
};

export function providerOf(repository: { provider: string }): DeliveryProvider {
  return PROVIDERS[codeHostOf(repository.provider)];
}
