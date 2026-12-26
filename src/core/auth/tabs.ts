import type { Claims } from './claims';
import { allows } from './claims';
import type { Feature } from './features';

export function openTabs<T extends string>(access: { claims: Claims }, tabs: readonly T[], doors: Partial<Record<T, Feature>>): T[] {
  return tabs.filter((tab) => {
    const door = doors[tab];
    return !door || allows(access, door);
  });
}

export function tabOf<T extends string>(requested: string | null | undefined, tabs: readonly T[]): T | null {
  return tabs.find((tab) => tab === requested) ?? tabs[0] ?? null;
}
