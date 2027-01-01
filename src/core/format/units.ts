/** Number formatting for screens. Locale-aware, and honest about what is not known. */
export const DASH = '—';

const plainFormats = new Map<string, Intl.NumberFormat>();

function plainFormat(locale: string, digits: number): Intl.NumberFormat {
  const key = `${locale}:${digits}`;
  const known = plainFormats.get(key);
  if (known) return known;
  const made = new Intl.NumberFormat(locale, { maximumFractionDigits: digits, minimumFractionDigits: 0 });
  plainFormats.set(key, made);
  return made;
}

export function formatNumber(value: number | null | undefined, locale: string, digits = 0): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return DASH;
  return plainFormat(locale, digits).format(value);
}

export function formatCompact(value: number | null | undefined, locale: string): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return DASH;
  if (Math.abs(value) < 1000) return formatNumber(value, locale, value < 10 && value % 1 !== 0 ? 2 : 1);
  return new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(value);
}

export function formatRate(value: number | null | undefined, locale: string): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return DASH;
  return `${formatCompact(value, locale)}/s`;
}

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];

export function formatBytes(value: number | null | undefined, locale: string): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return DASH;
  let size = Math.abs(value);
  let unit = 0;
  while (size >= 1024 && unit < BYTE_UNITS.length - 1) {
    size /= 1024;
    unit += 1;
  }
  const digits = size < 10 && unit > 0 ? 2 : size < 100 && unit > 0 ? 1 : 0;
  return `${value < 0 ? '-' : ''}${formatNumber(size, locale, digits)} ${BYTE_UNITS[unit]}`;
}

export function formatPercent(ratio: number | null | undefined, locale: string, digits = 1): string {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return DASH;
  return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: digits }).format(ratio);
}

export function formatMoney(value: number | null | undefined, currency: string, locale: string): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return DASH;
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: Math.abs(value) >= 100 ? 0 : 2 }).format(value);
  } catch {
    return `${value.toFixed(2)} ${currency}`;
  }
}

/** `3d 4h`, `12m 5s`, `850ms`: the two largest units are enough to read at a glance. */
const DURATION_UNITS: Record<string, { units: [string, number][]; ms: string; space: string }> = {
  'en-US': { units: [['d', 86_400], ['h', 3_600], ['m', 60], ['s', 1]], ms: 'ms', space: '' },
  'tr-TR': { units: [['g', 86_400], ['sa', 3_600], ['dk', 60], ['sn', 1]], ms: 'ms', space: ' ' },
};

/** A duration in at most two units: "4m 29s" in English, "4 dk 29 sn" in Turkish. */
export function formatDuration(seconds: number | null | undefined, locale = 'en-US'): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return DASH;
  const table = DURATION_UNITS[locale] ?? DURATION_UNITS['en-US'];
  if (seconds < 1) return `${Math.round(seconds * 1000)}${table.space}${table.ms}`;
  const units = table.units;
  const parts: string[] = [];
  let rest = Math.round(seconds);
  for (const [label, size] of units) {
    if (rest >= size) {
      const count = Math.floor(rest / size);
      rest -= count * size;
      parts.push(`${count}${table.space}${label}`);
    }
    if (parts.length === 2) break;
  }
  return parts.length ? parts.join(' ') : `0${table.space}${table.units[3][0]}`;
}

export function formatAgo(at: number | Date | null | undefined, now: number, locale = 'en-US'): string {
  if (at === null || at === undefined) return DASH;
  const time = at instanceof Date ? at.getTime() : at;
  return formatDuration(Math.max(1, Math.round((now - time) / 1000)), locale);
}
