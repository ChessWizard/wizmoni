import { createHmac, timingSafeEqual } from 'node:crypto';
import type { LinkKind } from '@/core/botflow/engine';
import { serverSecret } from '@/services/auth/secret';

export interface FlowLink {
  kind: LinkKind;
  run: string;
  flow: string;
  step: string;
  part: string;
}

const LETTERS: Record<LinkKind, string> = { open: 'o', verify: 'v', event: 'e' };
const PATHS: Record<LinkKind, string> = { open: '/api/bots/go/', verify: '/api/bots/verify/', event: '/api/bots/events/' };
const SIGNATURE_BYTES = 16;

export const TRACK_PATH = PATHS.open;

function sign(body: string): Buffer {
  return createHmac('sha256', serverSecret()).update(`flow-link:${body}`).digest().subarray(0, SIGNATURE_BYTES);
}

export function linkToken(link: FlowLink): string {
  const body = [LETTERS[link.kind], link.run, link.flow, link.step, link.part].join('.');
  return `${body}.${sign(body).toString('base64url')}`;
}

export function readLink(token: string, kind: LinkKind): FlowLink | null {
  if (token.length > 400) return null;
  const parts = token.split('.');
  if (parts.length !== 6 || parts[0] !== LETTERS[kind]) return null;
  const given = Buffer.from(parts[5], 'base64url');
  const expected = sign(parts.slice(0, 5).join('.'));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return { kind, run: parts[1], flow: parts[2], step: parts[3], part: parts[4] };
}

export function flowLink(base: string, link: FlowLink): string {
  return `${base}${PATHS[link.kind]}${linkToken(link)}`;
}

export function withoutTokens(text: string): string {
  return text.replace(/(\/api\/bots\/(?:go|verify|events)\/)[\w.-]+/g, '$1…');
}
