import type { MessageKey } from '@/shared/i18n/translate';
import type { IconName } from '@/shared/ui/icons';

export type NavItem = { segment: string; icon: IconName; label: MessageKey };

export const PROJECT_SECTIONS: { label: MessageKey; items: NavItem[] }[] = [
  {
    label: 'nav.section.observe',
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
    items: [
      { segment: 'incidents', icon: 'incident', label: 'nav.incidents' },
      { segment: 'notifications', icon: 'bell', label: 'nav.notifications' },
      { segment: 'assistant', icon: 'assistant', label: 'nav.assistant' },
      { segment: 'help', icon: 'book', label: 'nav.help' },
    ],
  },
  {
    label: 'nav.section.operate',
    items: [
      { segment: 'delivery', icon: 'rocket', label: 'nav.delivery' },
      { segment: 'planning', icon: 'gauge', label: 'nav.planning' },
      { segment: 'costs', icon: 'coins', label: 'nav.costs' },
      { segment: 'flows', icon: 'flows', label: 'nav.flows' },
      { segment: 'backups', icon: 'backups', label: 'nav.backups' },
    ],
  },
  {
    label: 'nav.section.tests',
    items: [{ segment: 'tests', icon: 'flask', label: 'nav.tests' }],
  },
  {
    label: 'nav.section.govern',
    items: [
      { segment: 'security', icon: 'shield', label: 'nav.security' },
      { segment: 'settings', icon: 'settings', label: 'nav.projectSettings' },
    ],
  },
];
