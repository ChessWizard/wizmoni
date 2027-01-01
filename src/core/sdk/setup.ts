import { z } from 'zod';
import type { ApiChatConfig } from '../api/contract';
import type { WebSettings } from '../webchat/model';
import { PACKAGE_MANAGERS, PAGE_TECHNOLOGIES, SCRIPT_SOURCES, SERVER_TECHNOLOGIES, SESSION_SERVERS } from './integrate/model';
import { PAGE_KINDS } from './protocol';
import { isVersion } from './versions';

export const DEVICES = ['desktop', 'tablet', 'phone'] as const;
export type Device = (typeof DEVICES)[number];

export const SUBJECT_KINDS = ['bot', 'project'] as const;
export type SubjectKind = (typeof SUBJECT_KINDS)[number];

const MAX_CONTENT = 4_000_000;

const record = z.record(z.string(), z.unknown());

/** How the code is taken: for what, and in which form. */
export const targetSchema = z.object({
  page: z.enum(PAGE_TECHNOLOGIES).catch('html'),
  server: z.enum(SERVER_TECHNOLOGIES).catch('node'),
  session: z.enum(SESSION_SERVERS).nullable().catch(null),
  typed: z.boolean().catch(true),
  source: z.enum(SCRIPT_SOURCES).catch('cdn'),
  pinned: z.boolean().catch(true),
  manager: z.enum(PACKAGE_MANAGERS).catch('npm'),
});
export type Target = z.infer<typeof targetSchema>;
export const USUAL_TARGET: Target = targetSchema.parse({});

/** A chat of your own design as it is being written: the finished one it began with, and the code that was changed. */
export const designSchema = z.object({ face: z.string().max(60), language: z.string().max(10).catch('en'), code: z.string().nullable().catch(null), css: z.string().nullable().catch(null) });
export type OwnDesign = z.infer<typeof designSchema>;

const contentSchema = z.object({
  settings: record.catch({}),
  design: designSchema.nullable().catch(null),
  values: z.record(z.string(), record).catch({}),
  operation: z.string().max(80).nullable().catch(null),
  stage: z.object({ page: z.enum(PAGE_KINDS).catch('shop'), mode: z.enum(['light', 'dark']).catch('light'), device: z.enum(DEVICES).catch('desktop'), language: z.string().max(10).nullable().catch(null) }).catch({ page: 'shop', mode: 'light', device: 'desktop', language: null }),
  target: targetSchema.catch(USUAL_TARGET),
});
/** Everything one opens a setup for again. It never holds a key. */
export type SetupContent = z.infer<typeof contentSchema>;

const sorted = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(sorted) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined).sort(([left], [right]) => (left < right ? -1 : 1)).map(([key, item]) => [key, sorted(item)])) : value;

/** Whether two setups say the same. The database keeps the names of an object in an order of its own. */
export const isSameContent = (left: SetupContent, right: SetupContent): boolean => JSON.stringify(sorted(left)) === JSON.stringify(sorted(right));

export const readContent = (value: unknown): SetupContent => contentSchema.parse(value && typeof value === 'object' ? value : {});
export const EMPTY_CONTENT: SetupContent = readContent({});

export const setupInputSchema = z
  .object({
    name: z.string().trim().min(1, 'sdk.error.name').max(120, 'sdk.error.name'),
    product: z.string().min(1).max(60),
    part: z.string().min(1).max(60),
    subject: z.object({ kind: z.enum(SUBJECT_KINDS), id: z.string().min(1).max(64) }).nullable().default(null),
    version: z.string().refine(isVersion).nullable().default(null),
    content: z.unknown().transform(readContent),
  })
  .refine((input) => JSON.stringify(input.content).length <= MAX_CONTENT, 'sdk.error.large')
  .refine((input) => !/wz(?:sk|cs)_[A-Za-z0-9_-]{16,}/.test(JSON.stringify(input.content)), 'sdk.error.secret');
export type SetupInput = z.input<typeof setupInputSchema>;

export interface SdkSetupView {
  id: string;
  name: string;
  product: string;
  part: string;
  subject: { kind: SubjectKind; id: string; name: string | null } | null;
  /** null: always the newest version. */
  version: string | null;
  technology: string;
  content: SetupContent;
  by: string | null;
  updatedAt: number;
}

export type SdkSetupRow = Omit<SdkSetupView, 'content'>;

/** Something the SDK can show or talk to: a bot today. */
export interface SdkSubject {
  kind: SubjectKind;
  id: string;
  name: string;
  about: string;
  isOn: boolean;
  /** The web chat of a bot, when it has one. */
  channelId: string | null;
  isWebOn: boolean;
  /** What a page is told about the bot; made of the usual settings while it has no web chat. */
  config: ApiChatConfig;
  web: WebSettings;
}

/** What still has to be there before a site can use the real thing. */
export interface SdkReadiness {
  apiUrl: string | null;
  servers: number;
  strangers: number;
  versions: string[];
}

export interface SubjectReadiness {
  pageKeys: { id: string; name: string; value: string; origins: string[] }[];
  serverKeys: { id: string; name: string; hint: string; scopes: string[] }[];
  /** The first and the latest visit from a site, without those of the simulator. */
  visits: { first: number; last: number; origin: string } | null;
}
