import type { Feature } from '@/core/auth/features';
import type { IconName } from '@/shared/ui/icons';

export interface HelpCenterTabSpec {
  key: string;
  icon: IconName;
  doors: readonly Feature[];
}

export const HELP_CENTER_TABS = [
  { key: 'content', icon: 'layers', doors: [] },
  { key: 'languages', icon: 'globe', doors: [] },
  { key: 'design', icon: 'palette', doors: ['help.centers.design'] },
  { key: 'routing', icon: 'link', doors: ['help.centers.routing', 'help.centers.domains'] },
  { key: 'claude', icon: 'assistant', doors: [] },
  { key: 'settings', icon: 'settings', doors: ['help.centers'] },
] as const satisfies readonly HelpCenterTabSpec[];

export type HelpCenterTab = (typeof HELP_CENTER_TABS)[number]['key'];

export function visibleTabs(allowed: (feature: Feature) => boolean): HelpCenterTab[] {
  const tabs: readonly (HelpCenterTabSpec & { key: HelpCenterTab })[] = HELP_CENTER_TABS;
  return tabs.filter((tab) => !tab.doors.length || tab.doors.some(allowed)).map((tab) => tab.key);
}

export function tabOf(value: string | undefined, allowed: (feature: Feature) => boolean): HelpCenterTab {
  const tabs = visibleTabs(allowed);
  return tabs.find((tab) => tab === value) ?? 'content';
}

export function centerPath(projectSlug: string, centerId: string, tab: HelpCenterTab = 'content'): string {
  return `/p/${projectSlug}/help/${centerId}${tab === 'content' ? '' : `?tab=${tab}`}`;
}

export function pagePath(projectSlug: string, centerId: string, pageId: string, language: string | null = null): string {
  return `/p/${projectSlug}/help/${centerId}/${pageId}${language ? `?lang=${language}` : ''}`;
}
