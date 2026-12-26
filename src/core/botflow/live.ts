import { z } from 'zod';
import { phoneDigits } from '../whatsapp/model';
import type { OutMessage } from './message';
import type { StepOf } from './model';
import { flowFormSchema } from './model';
import { MAX_TEST_FLOWS, flowPartSchema } from './part';

export const TEST_HOURS = 24;
export const MAX_TEST_TARGETS = 25;
export const MAX_TEST_NUMBERS = 50;

export const TEST_STARTS = ['now', 'message'] as const;
export type TestStart = (typeof TEST_STARTS)[number];

export const TARGET_STATES = ['waiting', 'sending', 'running', 'done', 'stopped', 'handoff', 'expired', 'failed'] as const;
export type TargetState = (typeof TARGET_STATES)[number];

const OVER = new Set<TargetState>(['done', 'stopped', 'handoff', 'expired', 'failed']);

export function isTargetState(value: string): value is TargetState {
  return (TARGET_STATES as readonly string[]).includes(value);
}

export function targetOver(state: TargetState): boolean {
  return OVER.has(state);
}

export function phoneProblem(value: string): 'empty' | 'letters' | 'country' | 'length' | null {
  const text = value.trim();
  if (!text) return 'empty';
  if (/[^\d\s()+.\-/]/.test(text)) return 'letters';
  const digits = phoneDigits(text);
  if (digits.startsWith('0')) return 'country';
  return digits.length < 8 || digits.length > 15 ? 'length' : null;
}

export function maskedPhone(digits: string): string {
  return digits.length <= 4 ? '••••' : `+${digits.slice(0, 2)}•••${digits.slice(-4)}`;
}

export interface ReadNumbers {
  numbers: { name: string; phone: string }[];
  wrong: string[];
}

const PHONE_RUN = /\+?\d[\d\s().\-/]{4,}\d/g;

function plainName(text: string): string {
  return text.replace(/^[\s,:|()\-–—]+|[\s,:|()\-–—]+$/g, '').slice(0, 80);
}

export function readNumbers(text: string): ReadNumbers {
  const numbers = new Map<string, string>();
  const wrong: string[] = [];
  for (const line of text.split(/[\n;]+/)) {
    const clean = line.trim();
    if (!clean) continue;
    const found = [...clean.matchAll(PHONE_RUN)];
    if (!found.length) wrong.push(clean);
    let at = 0;
    found.forEach((match, index) => {
      const before = plainName(clean.slice(at, match.index));
      at = match.index + match[0].length;
      const name = before || (index === found.length - 1 ? plainName(clean.slice(at)) : '');
      if (phoneProblem(match[0])) wrong.push(match[0].trim());
      else numbers.set(phoneDigits(match[0]), name || numbers.get(phoneDigits(match[0])) || '');
    });
  }
  return { numbers: [...numbers].map(([digits, name]) => ({ name, phone: digits })), wrong };
}

const phone = z
  .string()
  .max(40)
  .refine((value) => phoneProblem(value) === null, 'botflow.live.error.phone')
  .transform(phoneDigits);

export const testNumberSchema = z.object({ name: z.string().trim().max(80).default(''), phone });
export type TestNumberInput = z.infer<typeof testNumberSchema>;

const valueName = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/i);
const testValues = z.record(valueName, z.string().max(4000)).default({});

export const liveTestSchema = z.object({
  channelId: z.string().min(1).max(64),
  start: z.enum(TEST_STARTS),
  parts: z.array(flowPartSchema).min(1, 'botflow.live.error.flows').max(MAX_TEST_FLOWS, 'botflow.live.error.flows'),
  draft: z.object({ id: z.string().min(1).max(64), form: flowFormSchema }).nullable().default(null),
  numbers: z
    .array(testNumberSchema)
    .min(1, 'botflow.live.error.numbers')
    .max(MAX_TEST_TARGETS, 'botflow.live.error.tooMany')
    .transform((list) => [...new Map(list.map((item) => [item.phone, item])).values()]),
  values: testValues,
  keep: z.boolean().default(false),
});
export type LiveTestInput = z.input<typeof liveTestSchema>;

const short = z.string().max(4000);

export const personInputSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), text: short.min(1) }),
  z.object({ type: z.literal('choice'), id: z.string().min(1).max(300), label: z.string().max(300) }),
  z.object({ type: z.literal('form'), token: z.string().min(1).max(300), values: z.record(z.string().max(80), z.unknown()) }),
  z.object({ type: z.literal('location'), lat: z.number(), lng: z.number(), address: z.string().max(400) }),
  z.object({ type: z.literal('contact'), name: z.string().max(200), phone: z.string().max(40) }),
  z.object({ type: z.literal('order'), items: short, total: z.string().max(80) }),
  z.object({ type: z.literal('media'), media: z.string().max(20), caption: z.string().max(1024) }),
  z.object({ type: z.literal('open'), step: z.string().min(1).max(64) }),
  z.object({ type: z.literal('event'), data: z.record(z.string().max(40), z.unknown()) }),
  z.object({ type: z.literal('verify'), code: z.string().min(1).max(20) }),
  z.object({ type: z.literal('time') }),
]);
export type PersonInput = z.infer<typeof personInputSchema>;

export const testMoveSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('start'), part: z.number().int().min(0).max(MAX_TEST_FLOWS - 1), keep: z.boolean() }),
  z.object({ type: z.literal('stop') }),
]);
export type TestMove = z.infer<typeof testMoveSchema>;

export type EntryFrom = 'bot' | 'team' | 'person' | 'note';

export interface TestEntry {
  id: string;
  from: EntryFrom;
  at: number;
  text: string;
  author: string;
  out: OutMessage | null;
  flow: string;
  step: string;
  place: { flow: string; step: string } | null;
  event: string | null;
  panel: boolean;
  delivery: { state: string; at: number | null; error: string | null } | null;
  form: StepOf<'form'> | null;
}

export interface TestWaiting {
  for: string;
  until: number | null;
  flow: string;
  step: string;
  ask: string | null;
}

export interface TestTargetView {
  id: string;
  name: string;
  phone: string;
  state: TargetState;
  part: number;
  conversationId: string | null;
  step: string;
  stepName: string;
  flowName: string;
  waiting: TestWaiting | null;
  error: string | null;
  lastAt: number | null;
  failed: number;
}

export interface TestPartView {
  flow: string;
  name: string;
  from: string;
  fromName: string;
  to: string;
  toName: string;
}

export interface TestView {
  id: string;
  botId: string;
  active: boolean;
  start: TestStart;
  channel: { id: string; phone: string; via: string } | null;
  parts: TestPartView[];
  targets: TestTargetView[];
  by: string;
  createdAt: number;
  endsAt: number;
  endedAt: number | null;
}

export interface TestTalk {
  target: string;
  entries: TestEntry[];
  values: { name: string; value: string }[];
  more: boolean;
}
