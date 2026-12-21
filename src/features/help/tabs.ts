import type { IconName } from '@/shared/ui/icons';

export interface HelpCenterTabSpec {
  key: string;
  icon: IconName;
  requires: 'view' | 'configure';
}

export const HELP_CENTER_TABS = [
  { key: 'content', icon: 'layers', requires: 'view' },
  { key: 'languages', icon: 'globe', requires: 'view' },
  { key: 'design', icon: 'palette', requires: 'configure' },
  { key: 'routing', icon: 'link', requires: 'configure' },
  { key: 'claude', icon: 'assistant', requires: 'view' },
  { key: 'settings', icon: 'settings', requires: 'configure' },
] as const satisfies readonly HelpCenterTabSpec[];

export type HelpCenterTab = (typeof HELP_CENTER_TABS)[number]['key'];

export function visibleTabs(canConfigure: boolean): HelpCenterTab[] {
  return HELP_CENTER_TABS.filter((tab) => tab.requires === 'view' || canConfigure).map((tab) => tab.key);
}

export function tabOf(value: string | undefined, canConfigure: boolean): HelpCenterTab {
  const tabs = visibleTabs(canConfigure);
  return tabs.find((tab) => tab === value) ?? 'content';
}

export function centerPath(projectSlug: string, centerId: string, tab: HelpCenterTab = 'content'): string {
  return `/p/${projectSlug}/help/${centerId}${tab === 'content' ? '' : `?tab=${tab}`}`;
}

export function pagePath(projectSlug: string, centerId: string, pageId: string, language: string | null = null): string {
  return `/p/${projectSlug}/help/${centerId}/${pageId}${language ? `?lang=${language}` : ''}`;
}
