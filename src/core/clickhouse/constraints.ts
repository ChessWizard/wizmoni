export type QuerySettings = Record<string, string | number>;

const ABOVE = /Setting (\w+) shouldn't be greater than ([-+\d.eE]+)/;
const BELOW = /Setting (\w+) shouldn't be less than ([-+\d.eE]+)/;
const FIXED = /Setting (\w+) should not be changed/;

export function settingConstraint(message: string): { name: string; value: number | null } | null {
  const bound = ABOVE.exec(message) ?? BELOW.exec(message);
  if (bound) {
    const value = Number(bound[2]);
    return { name: bound[1], value: Number.isFinite(value) ? value : null };
  }
  const fixed = FIXED.exec(message);
  return fixed ? { name: fixed[1], value: null } : null;
}

export function withinConstraint(settings: QuerySettings, message: string): QuerySettings | null {
  const constraint = settingConstraint(message);
  if (!constraint || !(constraint.name in settings)) return null;
  const next = { ...settings };
  if (constraint.value === null) delete next[constraint.name];
  else if (Number(next[constraint.name]) === constraint.value) return null;
  else next[constraint.name] = constraint.value;
  return next;
}

export function applyLearned(settings: QuerySettings, learned: QuerySettings | undefined, dropped: ReadonlySet<string> | undefined): QuerySettings {
  const next: QuerySettings = { ...settings };
  for (const name of dropped ?? []) delete next[name];
  for (const [name, value] of Object.entries(learned ?? {})) {
    if (name in next) next[name] = value;
  }
  return next;
}
