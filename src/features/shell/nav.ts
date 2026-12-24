import type { Area } from '@/core/auth/claims';
import { areasOfSegment } from '@/core/auth/claims';
import type { ProjectTrait } from '@/core/projects/traits';
import { projectHas } from '@/core/projects/traits';
import type { MessageKey } from '@/shared/i18n/translate';
import type { IconName } from '@/shared/ui/icons';

export type NavItem = { segment: string; icon: IconName; label: MessageKey; trait?: ProjectTrait };

export function opensItem(item: NavItem, project: { areas?: readonly Area[]; environment?: string | null }): boolean {
  if (item.trait && !projectHas(project.environment, item.trait)) return false;
  return !project.areas || areasOfSegment(item.segment).some((area) => project.areas?.includes(area));
}

export interface NavEntry {
  key: string;
  href: string;
  icon: IconName;
  label: string;
  on: boolean;
}

export interface NavSection {
  id: string;
  label: string;
  icon: IconName;
  entries: NavEntry[];
}

export const PROJECT_SECTIONS: { label: MessageKey; icon: IconName; items: NavItem[] }[] = [
  {
    label: 'nav.section.observe',
    icon: 'pulse',
    items: [
      { segment: '', icon: 'home', label: 'nav.overview' },
      { segment: 'dashboards', icon: 'dashboard', label: 'nav.dashboards' },
      { segment: 'resources', icon: 'resources', label: 'nav.resources' },
      { segment: 'topology', icon: 'topology', label: 'nav.topology' },
      { segment: 'insights', icon: 'insights', label: 'nav.insights' },
      { segment: 'reliability', icon: 'target', label: 'nav.reliability' },
      { segment: 'traces', icon: 'trace', label: 'nav.traces' },
    ],
  },
  {
    label: 'nav.section.respond',
    icon: 'incident',
    items: [
      { segment: 'incidents', icon: 'incident', label: 'nav.incidents' },
      { segment: 'notifications', icon: 'bell', label: 'nav.notifications' },
      { segment: 'assistant', icon: 'assistant', label: 'nav.assistant' },
      { segment: 'help', icon: 'book', label: 'nav.help' },
    ],
  },
  {
    label: 'nav.section.operate',
    icon: 'rocket',
    items: [
      { segment: 'delivery', icon: 'rocket', label: 'nav.delivery' },
      { segment: 'environments', icon: 'key', label: 'nav.environments' },
      { segment: 'onprem', icon: 'server', label: 'nav.onprem', trait: 'installation' },
      { segment: 'planning', icon: 'gauge', label: 'nav.planning' },
      { segment: 'costs', icon: 'coins', label: 'nav.costs' },
      { segment: 'flows', icon: 'flows', label: 'nav.flows' },
      { segment: 'backups', icon: 'backups', label: 'nav.backups' },
    ],
  },
  {
    label: 'nav.section.tests',
    icon: 'flask',
    items: [{ segment: 'tests', icon: 'flask', label: 'nav.tests' }],
  },
  {
    label: 'nav.section.govern',
    icon: 'shield',
    items: [
      { segment: 'security', icon: 'shield', label: 'nav.security' },
      { segment: 'settings', icon: 'settings', label: 'nav.projectSettings' },
    ],
  },
];
