import type { Feature } from '../auth/features';

export const FILE_PLACES = {
  chat: { project: true, features: ['assistant.chat.files'] },
  analysis: { project: true, features: ['insights.claude', 'security.claude'] },
  incident: { project: true, features: ['incidents.claude'] },
  dashboard: { project: true, features: ['dashboards.edit.claude'] },
  workflow: { project: true, features: ['delivery.workflows.draft'] },
  deployflow: { project: true, features: ['delivery.deployFlows.claude'] },
  help: { project: true, features: ['help.claude'] },
  bots: { project: false, features: ['bots.claude'] },
  try: { project: false, features: ['bots.try'] },
  sdk: { project: false, features: ['sdk.claude'] },
  access: { project: false, features: [] },
} as const satisfies Record<string, { project: boolean; features: readonly Feature[] }>;

export type FilePlace = keyof typeof FILE_PLACES;

export function isFilePlace(value: unknown): value is FilePlace {
  return typeof value === 'string' && Object.hasOwn(FILE_PLACES, value);
}
