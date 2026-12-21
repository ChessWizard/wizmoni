/** The console settings tabs, shared by the page that loads them and the screen that draws them. */
export const SETTINGS_TABS = ['general', 'people', 'roles', 'security', 'assistant', 'mail', 'machines', 'data', 'account'] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];
