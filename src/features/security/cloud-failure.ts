import type { RepairId } from '@/core/cloudsec/repairs';
import { repairFacts } from '@/core/cloudsec/repairs';
import { describeError } from '@/core/format/errors';
import { failureState } from '@/services/cloudsec/parts';
import { RepairRefusal } from '@/services/cloudsec/repairs/model';

export interface CloudFailure {
  error: string;
  params?: Record<string, string | number>;
}

/** Why a cloud did not do what was asked; a missing right is named, so that it can be given. */
export function cloudFailure(error: unknown, repair: RepairId | null = null): CloudFailure {
  if (error instanceof RepairRefusal) return { error: error.key, params: error.params };
  const message = describeError(error).slice(0, 500);
  if (repair && failureState(error) === 'denied') return { error: 'cloudsec.error.denied', params: { needs: repairFacts(repair).needs, message } };
  return { error: message };
}
