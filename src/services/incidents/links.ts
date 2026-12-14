import { createHmac, timingSafeEqual } from 'node:crypto';
import { serverSecret } from '@/services/auth/secret';
import { publicUrl } from '@/services/paths';

export const ACK_TTL_MS = 24 * 3_600_000;

export interface AckClaim {
  incidentId: string;
  userId: string | null;
  expiresAt: number;
}

function sign(payload: string): Buffer {
  return createHmac('sha256', serverSecret()).update(`incident-ack.${payload}`).digest();
}

export function ackToken(incidentId: string, userId: string | null, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ i: incidentId, u: userId, e: now + ACK_TTL_MS }), 'utf8').toString('base64url');
  return `${payload}.${sign(payload).toString('base64url')}`;
}

export function readAckToken(token: string): AckClaim | null {
  const [payload, mac, extra] = token.split('.');
  if (!payload || !mac || extra !== undefined) return null;
  const expected = sign(payload);
  const given = Buffer.from(mac, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { i?: unknown; u?: unknown; e?: unknown };
    if (typeof data.i !== 'string' || typeof data.e !== 'number') return null;
    return { incidentId: data.i, userId: typeof data.u === 'string' ? data.u : null, expiresAt: data.e };
  } catch {
    return null;
  }
}

export function ackUrl(incidentId: string, userId: string | null): string | null {
  try {
    return publicUrl(`/ack/${ackToken(incidentId, userId)}`) ?? null;
  } catch {
    return null;
  }
}
