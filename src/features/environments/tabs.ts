export const ENV_TABS = ['values', 'targets', 'access', 'approvals', 'activity'] as const;
export type EnvTab = (typeof ENV_TABS)[number];
