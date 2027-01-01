import type { PlatformInfo } from './derive';

export type ScaleNote = { code: 'limits'; params: { min: number; max: number } } | { code: 'plan'; params: { plan: string; apps: number } };

/** What else changes with the number of instances: a limit of the automatic scaling that has to move, or the other apps on the same plan. */
export function scaleNotes(platform: string, info: Pick<PlatformInfo, 'minInstances' | 'maxInstances' | 'scalingMode' | 'shared'>, count: number): ScaleNote[] {
  const { minInstances: min, maxInstances: max, shared } = info;
  const moves = platform === 'aws_ecs' ? info.scalingMode === 'AUTOMATIC' : platform === 'azure_container_app';
  const limits = moves && min !== null && max !== null && (count > max || (platform === 'aws_ecs' && count < min));
  return [...(limits ? [{ code: 'limits' as const, params: { min, max } }] : []), ...(shared && shared.apps > 1 ? [{ code: 'plan' as const, params: { ...shared } }] : [])];
}
