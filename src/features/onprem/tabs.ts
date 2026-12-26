import type { Feature } from '@/core/auth/features';

export const ONPREM_TABS = ['overview', 'licence', 'upgrades', 'servers', 'remote', 'settings'] as const;
export type OnpremTab = (typeof ONPREM_TABS)[number];

export const ONPREM_TAB_FEATURE: Partial<Record<OnpremTab, Feature>> = { remote: 'onprem.remote' };
