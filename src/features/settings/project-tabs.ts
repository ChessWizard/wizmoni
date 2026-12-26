import type { Claims } from '@/core/auth/claims';
import { permits } from '@/core/auth/claims';
import type { Feature } from '@/core/auth/features';
import { openTabs } from '@/core/auth/tabs';

/** The tabs of a project's settings; kept outside the client screen so the server page can read them. */
export const PROJECT_TABS = ['general', 'providers', 'incidents', 'ingest', 'status', 'claude', 'danger'] as const;
export type ProjectTab = (typeof PROJECT_TABS)[number];

const DOORS: Partial<Record<ProjectTab, Feature>> = { status: 'reliability.statusPage', danger: 'settings.project.delete' };

export function projectTabs(access: { claims: Claims }): ProjectTab[] {
  return openTabs(access, PROJECT_TABS, DOORS).filter((tab) => tab !== 'incidents' || permits(access, 'incidents', 'view'));
}
