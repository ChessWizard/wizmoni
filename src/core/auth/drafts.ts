import type { AssistantGrants } from '@/core/claude/access';
import { ASSISTANT_GRANTS, grantsAbove } from '@/core/claude/access';
import type { Area, Claims, Level, Switch } from './claims';
import { AREAS, allows, areasAbove, byLevel, featuresAbove, levelAtLeast, switchedOn } from './claims';
import type { Feature } from './features';
import { FEATURE_KEYS, areaOf } from './features';

export function rebase<T extends object>(values: T, from: T, to: T): T {
  const out = { ...to } as Record<string, unknown>;
  const held = values as Record<string, unknown>;
  const before = from as Record<string, unknown>;
  for (const key of new Set([...Object.keys(to), ...Object.keys(from), ...Object.keys(values)])) {
    if (held[key] === before[key]) continue;
    if (held[key] === undefined) delete out[key];
    else out[key] = held[key];
  }
  return out as T;
}

export function levelAllowed(level: Level, area: Area, own: Claims, baselines: readonly Claims[]): boolean {
  return levelAtLeast(own[area], level) || baselines.some((base) => levelAtLeast(base[area], level));
}

export function featureAllowed(feature: Feature, own: Claims, baselines: readonly Claims[]): boolean {
  return allows({ claims: own }, feature) || baselines.some((base) => allows({ claims: base }, feature));
}

export function sameClaims(a: Claims, b: Claims): boolean {
  return AREAS.every((area) => a[area] === b[area]) && FEATURE_KEYS.every((feature) => switchedOn(a, feature) === switchedOn(b, feature));
}

function highest(levels: readonly Level[]): Level {
  return levels.reduce((best, level) => (levelAtLeast(level, best) ? level : best), 'none');
}

export function withFeature(claims: Claims, base: Claims, feature: Feature, open: boolean): Claims {
  const next: Claims = { ...claims };
  const wanted: Switch = open ? 'on' : 'off';
  const settled = base[feature] ?? (byLevel(claims, feature) ? 'on' : 'off');
  if (wanted !== settled) next[feature] = wanted;
  else if (base[feature]) next[feature] = base[feature];
  else delete next[feature];
  return next;
}

export function resetArea(claims: Claims, base: Claims, area: Area): Claims {
  const next: Claims = { ...claims, [area]: base[area] };
  for (const feature of FEATURE_KEYS) {
    if (areaOf(feature) !== area) continue;
    if (base[feature]) next[feature] = base[feature];
    else delete next[feature];
  }
  return next;
}

export function areaDiffers(claims: Claims, base: Claims, area: Area): number {
  return (claims[area] !== base[area] ? 1 : 0) + FEATURE_KEYS.filter((feature) => areaOf(feature) === area && featureDiffers(claims, base, feature)).length;
}

export function featureDiffers(claims: Claims, base: Claims, feature: Feature): boolean {
  return claims[feature] !== base[feature] && switchedOn(claims, feature) !== (base[feature] ? base[feature] === 'on' : byLevel(claims, feature));
}

export function capClaims(own: Claims, wanted: Claims, baselines: readonly Claims[]): { claims: Claims; capped: Area[]; closed: Feature[] } {
  const capped = areasAbove(own, wanted, baselines);
  const claims: Claims = { ...wanted };
  for (const area of capped) claims[area] = highest([own[area], ...baselines.map((base) => base[area])]);
  const closed = featuresAbove(own, claims, baselines);
  for (const feature of closed) claims[feature] = 'off';
  return { claims, capped, closed };
}

export function capGrants(own: AssistantGrants, wanted: AssistantGrants, baselines: readonly AssistantGrants[]): AssistantGrants {
  const out = { ...wanted };
  for (const grant of grantsAbove(own, wanted, baselines)) out[grant] = false;
  return out;
}

export function exceptionCount(claims: Claims, base: Claims, grants: AssistantGrants, grantBase: AssistantGrants): number {
  return AREAS.filter((area) => claims[area] !== base[area]).length + FEATURE_KEYS.filter((feature) => featureDiffers(claims, base, feature)).length + ASSISTANT_GRANTS.filter((grant) => grants[grant] !== grantBase[grant]).length;
}

export function initialsOf(name: string, email: string): string {
  const words = name.trim().split(/\s+/).filter((word) => /^\p{L}/u.test(word));
  const letters = words.length > 1 ? [words[0][0], words[words.length - 1][0]] : [...(words[0] ?? email).slice(0, 2)];
  return letters.join('').toLocaleUpperCase();
}
