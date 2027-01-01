export const ENV_TABS = ['values', 'targets', 'access', 'approvals', 'activity'] as const;
export type EnvTab = (typeof ENV_TABS)[number];

export function envTabs(rights: { secretsView: boolean; history: boolean }): EnvTab[] {
  return ENV_TABS.filter((tab) => (tab === 'access' ? rights.secretsView : tab === 'activity' ? rights.history : true));
}

export function environmentsHref(slug: string, place: { tab?: EnvTab; env?: string } = {}): string {
  const query = new URLSearchParams({ ...(place.env ? { env: place.env } : {}), ...(place.tab && place.tab !== 'values' ? { tab: place.tab } : {}) });
  return `/p/${slug}/environments${query.size ? `?${query}` : ''}`;
}
