export const ARCHIVE_MODES = ['escalates', '1h', '24h', '7d'] as const;
export type ArchiveMode = (typeof ARCHIVE_MODES)[number];

const ARCHIVE_MS: Record<ArchiveMode, number | null> = { escalates: null, '1h': 3_600_000, '24h': 86_400_000, '7d': 7 * 86_400_000 };

export function archiveSpanMs(mode: ArchiveMode): number | null {
  return ARCHIVE_MS[mode];
}

export function isArchiveMode(value: unknown): value is ArchiveMode {
  return typeof value === 'string' && (ARCHIVE_MODES as readonly string[]).includes(value);
}

export const ARCHIVE_LIVE_MS = 10 * 60_000;
export const RESOLVE_NOTE_MAX = 2000;
export const BULK_MAX = 200;

export const FINDING_BULK_ACTIONS = ['resolve', 'archive', 'reopen', 'acknowledge'] as const;
export type FindingBulkAction = (typeof FINDING_BULK_ACTIONS)[number];

export const INCIDENT_BULK_ACTIONS = ['acknowledge', 'resolve', 'archive', 'unarchive'] as const;
export type IncidentBulkAction = (typeof INCIDENT_BULK_ACTIONS)[number];
