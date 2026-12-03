/**
 * Redis's INFO answer: `# Section` headings, then `field:value` lines. Some values are
 * themselves lists of `name=value` pairs (keyspace, command stats, latency percentiles),
 * which `pairs` splits.
 */
export type InfoSections = Record<string, Record<string, string>>;

export function parseInfo(text: string): InfoSections {
  const sections: InfoSections = {};
  let current = sections.default ?? (sections.default = {});
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#')) {
      const name = line.slice(1).trim().toLowerCase();
      current = sections[name] ?? (sections[name] = {});
      continue;
    }
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    current[line.slice(0, colon)] = line.slice(colon + 1);
  }
  return sections;
}

/** `keys=10,expires=2,avg_ttl=0` → `{ keys: '10', expires: '2', avg_ttl: '0' }`. */
export function pairs(value: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!value) return out;
  for (const part of value.split(',')) {
    const equals = part.indexOf('=');
    if (equals > 0) out[part.slice(0, equals).trim()] = part.slice(equals + 1).trim();
  }
  return out;
}

/** A number from INFO, or null when the field is missing or not a number. */
export function infoNumber(section: Record<string, string> | undefined, field: string): number | null {
  const raw = section?.[field];
  if (raw === undefined || raw === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

/** Every field of every section, for the few that move between sections across versions. */
export function anyField(sections: InfoSections, field: string): string | undefined {
  for (const section of Object.values(sections)) if (field in section) return section[field];
  return undefined;
}
