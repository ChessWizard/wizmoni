/** The tabs of a project's settings; kept outside the client screen so the server page can read them. */
export const PROJECT_TABS = ['general', 'providers', 'incidents', 'ingest', 'status', 'claude', 'danger'] as const;
export type ProjectTab = (typeof PROJECT_TABS)[number];
