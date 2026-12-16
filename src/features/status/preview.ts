import type { StatusLayout, StatusTheme } from '@/core/status/design';
import type { DayBar, StatusComponent, StatusLevel } from '@/core/status/model';
import { DAY_MS, dayKeyOf, dayStart } from '@/core/status/model';
import type { PublicGroup, PublicIncident, PublicStatus } from '@/services/status/page';

export interface PreviewText {
  title: string;
  component: string;
  incident: string;
  update: string;
  notice: string;
  noticeUpdate: string;
}

function seed(text: string): number {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) hash = Math.imul(hash ^ text.charCodeAt(index), 16777619);
  return hash >>> 0;
}

function days(id: string, count: number, now: number): DayBar[] {
  const base = seed(id);
  const last = dayStart(now);
  const out: DayBar[] = [];
  for (let index = count - 1; index >= 0; index -= 1) {
    const roll = (base + index * 7919) % 97;
    const level: StatusLevel = roll === 3 ? 'major' : roll % 31 === 5 ? 'partial' : roll % 23 === 7 ? 'degraded' : 'operational';
    out.push({
      day: dayKeyOf(last - index * DAY_MS),
      uptime: level === 'operational' ? 1 : level === 'degraded' ? 0.997 : level === 'partial' ? 0.985 : 0.94,
      level,
      incidents: level === 'operational' ? 0 : 1,
      coverage: 1,
      partial: index === 0,
    });
  }
  return out;
}

export function previewStatus(input: {
  title: string;
  description: string;
  components: StatusComponent[];
  uptimeDays: number;
  historyDays: number;
  theme: StatusTheme;
  layout: StatusLayout;
  accent: string | null;
  text: PreviewText;
  now: number;
}): PublicStatus {
  const list: Pick<StatusComponent, 'id' | 'name' | 'description' | 'group'>[] = input.components.length
    ? input.components
    : [1, 2, 3].map((index) => ({ id: `c${index}`, name: `${input.text.component} ${index}`, description: '', group: '' }));
  const firstName = list[0]?.name ?? input.text.component;
  const groups = new Map<string, PublicGroup>();
  list.forEach((component, index) => {
    const bars = days(component.id, input.uptimeDays, input.now);
    const known = bars.filter((bar) => bar.uptime !== null);
    const uptime = known.length ? known.reduce((sum, bar) => sum + (bar.uptime ?? 0), 0) / known.length : null;
    const level: StatusLevel = index === 0 ? 'degraded' : 'operational';
    const group = groups.get(component.group) ?? { name: component.group, level: 'operational', components: [] };
    group.components.push({
      id: component.id,
      name: component.name,
      description: component.description,
      level,
      reason: level === 'degraded' ? 'slow' : null,
      since: level === 'degraded' ? input.now - 25 * 60_000 : null,
      measured: true,
      uptime,
      measuredDays: known.length,
      days: bars,
    });
    if (level !== 'operational') group.level = level;
    groups.set(component.group, group);
  });
  const started = input.now - 47 * 60_000;
  const active: PublicIncident[] = [
    {
      id: 'preview-notice',
      title: input.text.notice,
      level: 'operational',
      notice: true,
      status: 'monitoring',
      startedAt: input.now - 3 * 3600_000,
      resolvedAt: null,
      updatedAt: input.now - 3 * 3600_000,
      components: [],
      updates: [{ at: input.now - 3 * 3600_000, status: 'monitoring', text: input.text.noticeUpdate }],
    },
    {
      id: 'preview-incident',
      title: input.text.incident,
      level: 'degraded',
      notice: false,
      status: 'identified',
      startedAt: started,
      resolvedAt: null,
      updatedAt: input.now - 12 * 60_000,
      components: [firstName],
      updates: [
        { at: input.now - 12 * 60_000, status: 'identified', text: input.text.update },
        { at: started, status: 'investigating', text: input.text.incident },
      ],
    },
  ];
  return {
    slug: 'preview',
    title: input.title || input.text.title,
    description: input.description || null,
    noindex: true,
    theme: input.theme,
    layout: input.layout,
    accent: input.accent,
    url: null,
    level: 'degraded',
    reason: 'slow',
    updatedAt: input.now,
    uptimeDays: input.uptimeDays,
    historyDays: input.historyDays,
    groups: [...groups.values()],
    active,
    past: [],
    maintenance: [],
  };
}
