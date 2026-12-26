export const ENV_TABS = ['values', 'targets', 'access', 'approvals', 'activity'] as const;
export type EnvTab = (typeof ENV_TABS)[number];

export function envTabs(rights: { secretsView: boolean; history: boolean }): EnvTab[] {
  return ENV_TABS.filter((tab) => (tab === 'access' ? rights.secretsView : tab === 'activity' ? rights.history : true));
}
