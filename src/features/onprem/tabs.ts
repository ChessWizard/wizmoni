export const ONPREM_TABS = ['overview', 'licence', 'upgrades', 'servers', 'settings'] as const;
export type OnpremTab = (typeof ONPREM_TABS)[number];
