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
  canConfigure,
  canOperate,
}: {
  projectId: string;
  manage: CostsManage;
  status: CostSourceStatus[];
  resources: PickableResource[];
  canConfigure: boolean;
  canOperate: boolean;
}) {
  const router = useRouter();
  return <CostSources projectId={projectId} manage={manage} status={status} resources={resources} canConfigure={canConfigure} canOperate={canOperate} onChanged={() => router.refresh()} />;
}
