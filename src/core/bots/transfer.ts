import { z } from 'zod';
import type { Feature } from '../auth/features';
import { secretsIn } from '../botflow/check';
import { MAX_TEST_NUMBERS, testNumberSchema } from '../botflow/live';
import { FLOW_DESCRIPTION_MAX, FLOW_NAME_MAX, MAX_FLOWS, SECRET_NAME, flowDefinitionSchema } from '../botflow/model';
import type { FlowDefinition } from '../botflow/model';
import { flowTimingSchema } from '../botflow/schedule';
import { meetSettingsSchema } from '../meet/model';
import { PICTURE_NAME_MAX, isPictureRef } from '../pictures/model';
import { slackSettingsSchema } from '../slack/model';
import { webSettingsSchema } from '../webchat/model';
import { whatsappSettingsSchema } from '../whatsapp/model';
import { BOT_TEXT_MAX } from './limits';
import { BOT_NAME_MAX, KNOWLEDGE_MAX_ENTRIES, MAX_BOT_PROJECTS, MAX_GRANT_RESOURCES, botFormSchema, botTextSize, grantSchema, knowledgeSchema } from './model';
import { storageSchema } from './storage';
import { MAX_SOURCES, SOURCE_KINDS, SOURCE_NAME_MAX, sourceConfigSchema } from './sources';

export const BOT_FILE = 'wizmoni-bot';
export const BOT_FILE_VERSION = 1;
export const MAX_BOT_FILE_BYTES = 32_000_000;
export const MAX_FILE_CHANNELS = 20;
export const MAX_FILE_PICTURES = 20;
export const MAX_FILE_PICTURE_CHARS = 20_000_000;

export const BOT_PARTS = ['knowledge', 'sources', 'flows', 'channels', 'access', 'people'] as const;
export type BotPart = (typeof BOT_PARTS)[number];

export const EXPORT_FEATURE: Record<BotPart, Feature> = {
  knowledge: 'bots.knowledge',
  sources: 'bots.sources',
  flows: 'bots.flows.edit',
  channels: 'bots.channels',
  access: 'bots.manage',
  people: 'bots.channels',
};

export const IMPORT_FEATURE: Record<Exclude<BotPart, 'access'>, Feature> = {
  knowledge: 'bots.knowledge',
  sources: 'bots.sources.manage',
  flows: 'bots.flows.edit',
  channels: 'bots.channels',
  people: 'bots.channels',
};

const slug = z.string().trim().min(1).max(64);
const label = z.string().trim().max(200).default('');

const accessEntry = z.object({
  project: z.object({ slug, name: label }),
  scopes: grantSchema.shape.scopes,
  limited: z.boolean().default(false),
  resources: z.array(z.object({ name: z.string().trim().min(1).max(200), kind: z.string().trim().max(40).default('') })).max(MAX_GRANT_RESOURCES).default([]),
});
export type FileAccess = z.infer<typeof accessEntry>;

const sourceEntry = z.object({
  kind: z.enum(SOURCE_KINDS),
  name: z.string().trim().min(1).max(SOURCE_NAME_MAX),
  url: z.string().trim().max(2000).default(''),
  enabled: z.boolean().default(true),
  ...sourceConfigSchema.pick({ urls: true, include: true, exclude: true, maxPages: true, maxDepth: true, liveRead: true, refreshHours: true, auth: true, headerName: true, allowed: true }).shape,
});
export type FileSource = z.infer<typeof sourceEntry>;

const flowEntry = z.object({
  name: z.string().trim().min(1, 'botflow.error.name').max(FLOW_NAME_MAX, 'botflow.error.name'),
  description: z.string().trim().max(FLOW_DESCRIPTION_MAX).default(''),
  definition: flowDefinitionSchema,
  published: z.union([z.boolean(), flowDefinitionSchema]).default(false),
  enabled: z.boolean().default(false),
  timing: flowTimingSchema.prefault({}),
});
export type FileFlow = z.infer<typeof flowEntry>;

const channelBase = { label, enabled: z.boolean().default(true), limited: z.boolean().default(false), defaultProject: slug.nullable().default(null) };

const channelEntry = z.discriminatedUnion('provider', [
  z.object({
    ...channelBase,
    provider: z.literal('slack'),
    people: z.array(z.string().trim().min(1).max(320)).max(500).default([]),
    channelProjects: z.record(z.string().trim().max(30), slug).default({}),
    settings: slackSettingsSchema.omit({ userIds: true, defaultProjectId: true, channelProjects: true }),
  }),
  z.object({ ...channelBase, provider: z.literal('whatsapp'), settings: whatsappSettingsSchema.omit({ defaultProjectId: true }) }),
  z.object({ ...channelBase, provider: z.literal('meet'), voiceCredential: label, settings: meetSettingsSchema.omit({ ttsCredentialId: true, defaultProjectId: true }) }),
  z.object({ ...channelBase, provider: z.literal('web'), settings: webSettingsSchema.omit({ defaultProjectId: true }) }),
]);
export type FileChannel = z.infer<typeof channelEntry>;

const pictureEntry = z.object({ ref: z.string().refine(isPictureRef), name: z.string().trim().max(PICTURE_NAME_MAX).default(''), data: z.base64().max(MAX_FILE_PICTURE_CHARS) });
export type FilePicture = z.infer<typeof pictureEntry>;

type FileBot = z.infer<z.ZodObject<typeof botFormSchema.shape>>;

function settled(bot: FileBot): FileBot {
  const config = { ...bot.config };
  if (bot.audience === 'external') config.actions = 'none';
  if (config.unknownPolicy === 'handoff' && !config.handoffMessage) config.unknownPolicy = 'say';
  return { ...bot, config };
}

export const botFileSchema = z.object({
  kind: z.literal(BOT_FILE),
  version: z.number().int().min(1).max(BOT_FILE_VERSION),
  exportedAt: z.string().max(40).default(''),
  bot: z.object(botFormSchema.shape).transform(settled),
  storage: storageSchema.optional(),
  knowledge: z.array(knowledgeSchema).max(KNOWLEDGE_MAX_ENTRIES, 'bots.error.knowledgeCount').default([]),
  sources: z.array(sourceEntry).max(MAX_SOURCES, 'bots.sources.error.tooMany').default([]),
  flows: z.array(flowEntry).max(MAX_FLOWS, 'botflow.error.count').default([]),
  channels: z.array(channelEntry).max(MAX_FILE_CHANNELS).default([]),
  access: z.array(accessEntry).max(MAX_BOT_PROJECTS, 'bots.error.projects').default([]),
  testNumbers: z.array(testNumberSchema).max(MAX_TEST_NUMBERS).default([]),
  pictures: z.array(pictureEntry).max(MAX_FILE_PICTURES).default([]),
});
export type BotFile = z.infer<typeof botFileSchema>;

export const FILE_SECTIONS = ['bot', 'storage', 'knowledge', 'sources', 'flows', 'channels', 'access', 'testNumbers', 'pictures'] as const;
export type FileSection = (typeof FILE_SECTIONS)[number];

export interface FileProblem {
  error: string;
  params?: Record<string, string | number>;
}

function problemOf(issue: z.core.$ZodIssue): FileProblem {
  const [section, index] = issue.path;
  if (!FILE_SECTIONS.includes(section as FileSection)) return { error: 'bots.transfer.error.file' };
  const reason = /^[a-z]+\.[\w.]+$/i.test(issue.message) ? `msg:${issue.message}` : '';
  const params = { section: `msg:bots.transfer.section.${String(section)}`, number: typeof index === 'number' ? index + 1 : 0, reason };
  if (typeof index === 'number') return { error: reason ? 'bots.transfer.error.itemReason' : 'bots.transfer.error.item', params };
  return { error: reason ? 'bots.transfer.error.sectionReason' : 'bots.transfer.error.section', params };
}

export function readBotFile(text: string): { file: BotFile } | FileProblem {
  try {
    return parseBotFile(JSON.parse(text.replace(/^\uFEFF/, '')));
  } catch {
    return { error: 'bots.transfer.error.file' };
  }
}

export function parseBotFile(value: unknown): { file: BotFile } | FileProblem {
  const head = z.object({ kind: z.string(), version: z.number().default(1) }).safeParse(value);
  if (!head.success) return { error: 'bots.transfer.error.file' };
  if (head.data.kind === 'wizmoni-flow') return { error: 'bots.transfer.error.flowFile' };
  if (head.data.kind !== BOT_FILE) return { error: 'bots.transfer.error.file' };
  if (head.data.version > BOT_FILE_VERSION) return { error: 'bots.transfer.error.newer' };
  const parsed = botFileSchema.safeParse(value);
  if (!parsed.success) return problemOf(parsed.error.issues[0]);
  if (botTextSize(parsed.data.bot.config, parsed.data.knowledge) > BOT_TEXT_MAX) return { error: 'bots.error.knowledgeSize' };
  return { file: parsed.data };
}

export function writeBotFile(file: BotFile): string {
  const text = JSON.stringify(file, null, 2);
  return text.length * 2 <= MAX_BOT_FILE_BYTES ? text : JSON.stringify(file);
}

export function publishedOf(flow: Pick<FileFlow, 'definition' | 'published'>): FlowDefinition | null {
  if (flow.published === true) return flow.definition;
  return flow.published || null;
}

export function fileSecrets(flows: readonly Pick<FileFlow, 'definition' | 'published'>[]): string[] {
  const names = new Set<string>();
  for (const flow of flows) {
    for (const definition of [flow.definition, publishedOf(flow)]) {
      for (const step of definition?.steps ?? []) if (step.kind === 'request') for (const name of secretsIn(step)) if (SECRET_NAME.test(name)) names.add(name);
    }
  }
  return [...names].sort();
}

const KEY_HEADER = /authorization|cookie|token|secret|password|(?:api|access|auth)[-_]?key/i;

export function writtenKeys(flows: readonly Pick<FileFlow, 'name' | 'definition' | 'published'>[]): { flow: string; step: string }[] {
  const found = new Map<string, { flow: string; step: string }>();
  const literal = (value: string) => Boolean(value.trim()) && !value.includes('{{');
  for (const flow of flows) {
    for (const definition of [flow.definition, publishedOf(flow)]) {
      for (const step of definition?.steps ?? []) {
        const written = step.kind === 'request' ? step.headers.some((header) => KEY_HEADER.test(header.name) && literal(header.value)) : step.kind === 'set' && step.values.some((item) => item.secret && literal(item.value));
        if (written) found.set(`${flow.name}/${step.id}`, { flow: flow.name, step: step.name || step.id });
      }
    }
  }
  return [...found.values()];
}

export function needsToken(source: Pick<FileSource, 'kind' | 'auth'>): boolean {
  return source.kind === 'mcp' && source.auth !== 'none';
}

export function partCounts(file: BotFile): Record<BotPart, number> {
  const people = file.channels.reduce((sum, channel) => sum + (channel.provider === 'slack' ? channel.people.length : channel.provider === 'whatsapp' ? channel.settings.allowList.length : 0), file.testNumbers.length);
  return { knowledge: file.knowledge.length, sources: file.sources.length, flows: file.flows.length, channels: file.channels.length, access: file.access.length, people };
}

export function withoutPeople(channel: FileChannel): FileChannel {
  if (channel.provider === 'slack') return { ...channel, people: [] };
  if (channel.provider === 'whatsapp') return { ...channel, settings: { ...channel.settings, allowList: [] } };
  return channel;
}

export function onlyParts(file: BotFile, parts: readonly BotPart[]): BotFile {
  const kept = new Set(parts);
  return {
    ...file,
    knowledge: kept.has('knowledge') ? file.knowledge : [],
    sources: kept.has('sources') ? file.sources : [],
    flows: kept.has('flows') ? file.flows : [],
    channels: kept.has('channels') ? (kept.has('people') ? file.channels : file.channels.map(withoutPeople)) : [],
    access: kept.has('access') ? file.access : [],
    testNumbers: kept.has('people') ? file.testNumbers : [],
    pictures: kept.has('channels') ? file.pictures : [],
  };
}

const plain = (value: string) => value.trim().toLocaleLowerCase('en');

export function matchProject(wanted: { slug: string; name: string }, projects: readonly { id: string; slug: string; name: string }[]): string | null {
  const bySlug = projects.find((project) => project.slug === wanted.slug);
  if (bySlug) return bySlug.id;
  const byName = wanted.name ? projects.filter((project) => plain(project.name) === plain(wanted.name)) : [];
  return byName.length === 1 ? byName[0].id : null;
}

export function matchResources(wanted: readonly { name: string; kind: string }[], resources: readonly { id: string; name: string; kind: string }[]): { ids: string[]; missing: string[] } {
  const ids = new Set<string>();
  const missing: string[] = [];
  for (const item of wanted) {
    const named = resources.filter((resource) => plain(resource.name) === plain(item.name));
    const found = named.find((resource) => resource.kind === item.kind) ?? (named.length === 1 ? named[0] : null);
    if (found) ids.add(found.id);
    else missing.push(item.name);
  }
  return { ids: [...ids], missing };
}

export function freeName(wanted: string, taken: ReadonlySet<string>, max = BOT_NAME_MAX): string {
  const base = wanted.trim().slice(0, max);
  if (!taken.has(plain(base))) return base;
  for (let index = 2; ; index += 1) {
    const tail = ` ${index}`;
    const candidate = `${base.slice(0, max - tail.length).trimEnd()}${tail}`;
    if (!taken.has(plain(candidate))) return candidate;
  }
}

export const importChoicesSchema = z.object({
  name: z.string().trim().min(1, 'bots.error.name').max(BOT_NAME_MAX, 'bots.error.name'),
  parts: z.array(z.enum(BOT_PARTS)).max(BOT_PARTS.length),
  publish: z.boolean().default(true),
  projects: z.record(slug, z.string().max(64)).default({}),
  secrets: z.record(z.string().regex(SECRET_NAME), z.string().max(4000)).default({}),
});
export type ImportChoices = z.infer<typeof importChoicesSchema>;
