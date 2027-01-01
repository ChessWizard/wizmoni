import type { CloudIssue, CloudPart, PartReading, PartState } from '@/core/cloudsec/model';
import { describeError } from '@/core/format/errors';
import { AwsError } from '@/services/aws/send';
import { AzureError } from '@/services/azure/client';
import { GcpError } from '@/services/gcp/auth';

export interface PartResult {
  issues: CloudIssue[];
  count: number | null;
  more?: boolean;
}

export interface PartRead {
  reading: PartReading;
  issues: CloudIssue[];
}

const OFF = /has not been used in project|it is disabled|not subscribed to|SubscriptionNotRegistered|MissingSubscriptionRegistration|not registered to use|OptInRequired|SubscriptionRequiredException|Security Command Center is not enabled/i;
const DENIED = /AccessDenied|UnauthorizedOperation|AuthorizationFailed|NotAuthorized|Forbidden/i;

export function failureState(error: unknown): Exclude<PartState, 'read'> {
  const message = error instanceof Error ? error.message : String(error);
  if (OFF.test(message)) return 'off';
  const status = error instanceof GcpError || error instanceof AwsError || error instanceof AzureError ? error.status : 0;
  return status === 401 || status === 403 || DENIED.test(message) ? 'denied' : 'failed';
}

/** Reads one part of an account; a part that cannot be read is told as such and stops none of the others. */
export async function readPart(part: CloudPart, needs: string, read: () => Promise<PartResult>, source: string | null = null): Promise<PartRead> {
  try {
    const { issues, count, more = false } = await read();
    return { issues, reading: { part, source, state: 'read', count, more, message: null, needs } };
  } catch (error) {
    return { issues: [], reading: { part, source, state: failureState(error), count: null, more: false, message: describeError(error).slice(0, 400), needs } };
  }
}
