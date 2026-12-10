import type { ExplorerColumn } from './catalog';

export function rawText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return JSON.stringify(value, null, 2);
  const text = String(value);
  const trimmed = text.trim();
  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    try {
      return JSON.stringify(JSON.parse(trimmed), null, 2);
    } catch {
      return text;
    }
  }
  return text;
}

export function rowJson(columns: ExplorerColumn[], row: Record<string, unknown>): string {
  return JSON.stringify(Object.fromEntries(columns.map((column) => [column.key, row[column.key] ?? null])), null, 2);
}
