export const ONPREM_TABS = ['overview', 'licence', 'upgrades', 'servers', 'remote', 'settings'] as const;
export type OnpremTab = (typeof ONPREM_TABS)[number];
