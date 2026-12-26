'use client';

import { useRouter } from 'next/navigation';
import type { CostSourceStatus } from '@/services/costs/read';
import type { CostsManage } from './cost-sources';
import { CostSources } from './cost-sources';
import type { PickableResource } from './resource-picker';

export function SourcesTab({
  projectId,
  manage,
  status,
  resources,
}: {
  projectId: string;
  manage: CostsManage;
  status: CostSourceStatus[];
  resources: PickableResource[];
}) {
  const router = useRouter();
  return <CostSources projectId={projectId} manage={manage} status={status} resources={resources} onChanged={() => router.refresh()} />;
}
