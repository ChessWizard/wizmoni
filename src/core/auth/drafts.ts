import type { AssistantGrants } from '@/core/claude/access';
import { ASSISTANT_GRANTS, grantsAbove } from '@/core/claude/access';
import type { Area, Claims, Level } from './claims';
import { AREAS, areasAbove, levelAtLeast } from './claims';

export function rebase<K extends string, V>(values: Record<K, V>, from: Record<K, V>, to: Record<K, V>): Record<K, V> {
  const out = { ...to };
  for (const key of Object.keys(to) as K[]) if (values[key] !== from[key]) out[key] = values[key];
  return out;
}

export function levelAllowed(level: Level, area: Area, own: Claims, baselines: readonly Claims[]): boolean {
  return levelAtLeast(own[area], level) || baselines.some((base) => levelAtLeast(base[area], level));
}

function highest(levels: readonly Level[]): Level {
  return levels.reduce((best, level) => (levelAtLeast(level, best) ? level : best), 'none');
}

export function capClaims(own: Claims, wanted: Claims, baselines: readonly Claims[]): { claims: Claims; capped: Area[] } {
  const capped = areasAbove(own, wanted, baselines);
  const claims = { ...wanted };
  for (const area of capped) claims[area] = highest([own[area], ...baselines.map((base) => base[area])]);
  return { claims, capped };
}

export function capGrants(own: AssistantGrants, wanted: AssistantGrants, baselines: readonly AssistantGrants[]): AssistantGrants {
  const out = { ...wanted };
  for (const grant of grantsAbove(own, wanted, baselines)) out[grant] = false;
  return out;
}

export function exceptionCount(claims: Claims, base: Claims, grants: AssistantGrants, grantBase: AssistantGrants): number {
  return AREAS.filter((area) => claims[area] !== base[area]).length + ASSISTANT_GRANTS.filter((grant) => grants[grant] !== grantBase[grant]).length;
}

export function initialsOf(name: string, email: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0][0], words[words.length - 1][0]] : [...(words[0] ?? email).slice(0, 2)];
  return letters.join('').toLocaleUpperCase();
}
