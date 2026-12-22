import { createHmac } from 'node:crypto';
import { serverSecret } from '@/services/auth/secret';

export function printOf(value: string): string {
  return createHmac('sha256', serverSecret()).update('environment-value:').update(value).digest('base64url').slice(0, 22);
}
