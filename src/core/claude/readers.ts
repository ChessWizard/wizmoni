import type { Feature } from '@/core/auth/features';

const ALSO: Record<string, readonly Feature[]> = {
  security: ['security.claude'],
  pull: ['delivery.pulls'],
  pullReview: ['delivery.pulls'],
  conflict: ['delivery.pulls'],
  run: ['delivery.runs'],
  workflow: ['delivery.workflows'],
};

/** The permissions of which one is enough to read an analysis: the list of analyses, or the screen the analysis belongs to. */
export const analysisReaders = (kind: string): Feature[] => ['insights.analyses', ...(ALSO[kind] ?? [])];
