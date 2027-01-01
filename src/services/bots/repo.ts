import type { Bot, BotGrant, BotKnowledge, Prisma } from '@prisma/client';
import { inPool } from '@/core/async/pool';
import type { Amount } from '@/core/bots/amounts';
import { botRoom } from '@/core/bots/limits';
import type { AccessScope, Audience, BotConfig, BotFormData, BotPurpose, Grant, GrantRole, KnowledgeInput } from '@/core/bots/model';
import type { BotStorage } from '@/core/bots/storage';
import { DEFAULT_STORAGE, storageSchema } from '@/core/bots/storage';
import { ACCESS_SCOPES, AUDIENCES, BOT_PURPOSES, GRANT_ROLES, KNOWLEDGE_MAX_ENTRIES, ROLE_SCOPES, botConfigSchema, botTextSize, knowledgeSchema, orderedScopes, roleOfScopes } from '@/core/bots/model';
import { resolveChoice } from '@/core/claude/processes';
import { coded } from '@/core/format/coded';
import { prisma } from '@/services/db/client';
import { assistantSettings } from '@/services/settings/settings';
import { talkAmount } from './amounts';
import { copyFlows } from './flows';

const AT_ONCE = 4;

export interface BotRecord {
  id: string;
  name: string;
  description: string;
  purpose: BotPurpose;
  audience: Audience;
  enabled: boolean;
  config: BotConfig;
  storage: BotStorage;
  storeId: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface GrantView {
  projectId: string;
  slug: string;
  name: string;
  role: GrantRole;
  scopes: AccessScope[];
  resources: string[];
}

export interface KnowledgeView {
  id: string;
  title: string;
  content: string;
  enabled: boolean;
  position: number;
  updatedAt: number;
}

const pick = <T extends string>(list: readonly T[], value: string, fallback: T): T => ((list as readonly string[]).includes(value) ? (value as T) : fallback);

export function storageOf(value: unknown): BotStorage {
  const parsed = storageSchema.safeParse(value ?? {});
  return parsed.success ? parsed.data : DEFAULT_STORAGE;
}

export async function masksPersonal(where: Prisma.BotWhereInput): Promise<boolean> {
  const bot = await prisma.bot.findFirst({ where, select: { storage: true } });
  return storageOf(bot?.storage).mask;
}

export function botRecord(row: Bot): BotRecord {
  const parsed = botConfigSchema.safeParse(row.config);
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    purpose: pick(BOT_PURPOSES, row.purpose, 'custom'),
    audience: pick(AUDIENCES, row.audience, 'internal'),
    enabled: row.enabled,
    config: parsed.success ? parsed.data : botConfigSchema.parse({}),
    storage: storageOf(row.storage),
    storeId: row.storeId ?? null,
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
  };
}

function scopesOf(values: readonly string[]): AccessScope[] {
  return orderedScopes(values.filter((value): value is AccessScope => (ACCESS_SCOPES as readonly string[]).includes(value)));
}

export function grantView(row: BotGrant & { project: { slug: string; name: string } }): GrantView {
  const stored = scopesOf(row.scopes);
  const role = pick(GRANT_ROLES, row.role, roleOfScopes(stored));
  const scopes = role === 'custom' ? stored : [...ROLE_SCOPES[role]];
  return { projectId: row.projectId, slug: row.project.slug, name: row.project.name, role, scopes, resources: [...row.resources] };
}

export function knowledgeView(row: BotKnowledge): KnowledgeView {
  return { id: row.id, title: row.title, content: row.content, enabled: row.enabled, position: row.position, updatedAt: row.updatedAt.getTime() };
}

export async function botById(id: string): Promise<BotRecord | null> {
  const row = await prisma.bot.findUnique({ where: { id } });
  return row ? botRecord(row) : null;
}

export async function botGrants(botId: string): Promise<GrantView[]> {
  const rows = await prisma.botGrant.findMany({ where: { botId }, include: { project: { select: { slug: true, name: true } } } });
  return rows.map(grantView).sort((a, b) => a.name.localeCompare(b.name));
}

export async function botKnowledge(botId: string, onlyEnabled = false): Promise<KnowledgeView[]> {
  const rows = await prisma.botKnowledge.findMany({ where: { botId, ...(onlyEnabled ? { enabled: true } : {}) }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] });
  return rows.map(knowledgeView);
}

function botData(form: BotFormData): Omit<Prisma.BotCreateInput, 'createdById'> {
  return { name: form.name, description: form.description, purpose: form.purpose, audience: form.audience, enabled: form.enabled, config: form.config as object };
}

export class KnowledgeLimit extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'KnowledgeLimit';
  }
}

type Entry = { title: string; content: string; enabled: boolean };

export async function botTextProblem(config: BotConfig, knowledge: readonly Entry[]): Promise<string | null> {
  const used = botTextSize(config, knowledge);
  const { model } = resolveChoice(await assistantSettings(), null, 'chat', { model: config.model, effort: config.effort });
  const limit = botRoom(model);
  return used > limit ? coded('bots.error.textSize', { used, limit, model }) : null;
}

async function checkText(config: BotConfig, knowledge: readonly Entry[]): Promise<void> {
  if (knowledge.length > KNOWLEDGE_MAX_ENTRIES) throw new KnowledgeLimit('bots.error.knowledgeCount');
  const problem = await botTextProblem(config, knowledge);
  if (problem) throw new KnowledgeLimit(problem);
}

export async function createBot(form: BotFormData, grants: readonly Grant[], actorId: string, knowledge: readonly { title: string; content: string }[] = []): Promise<BotRecord> {
  await checkText(form.config, knowledge.map((entry) => ({ ...entry, enabled: true })));
  const row = await prisma.$transaction(async (tx) => {
    const bot = await tx.bot.create({ data: { ...botData(form), createdById: actorId } });
    if (grants.length) await tx.botGrant.createMany({ data: grants.map((grant) => ({ botId: bot.id, projectId: grant.projectId, role: roleOfScopes(grant.scopes), scopes: orderedScopes(grant.scopes), resources: grant.resources })) });
    if (knowledge.length) await tx.botKnowledge.createMany({ data: knowledge.map((entry, position) => ({ botId: bot.id, title: entry.title, content: entry.content, enabled: true, position })) });
    return bot;
  });
  return botRecord(row);
}

export async function updateBot(id: string, form: BotFormData): Promise<BotRecord> {
  const [before, knowledge] = await Promise.all([botById(id), botKnowledge(id, true)]);
  if (!before || before.config.model !== form.config.model || botTextSize(form.config, []) > botTextSize(before.config, [])) await checkText(form.config, knowledge);
  return botRecord(await prisma.bot.update({ where: { id }, data: botData(form) }));
}

export async function setBotEnabled(id: string, enabled: boolean): Promise<void> {
  await prisma.bot.update({ where: { id }, data: { enabled } });
}

export async function deleteBot(id: string): Promise<void> {
  await prisma.bot.delete({ where: { id } });
}

export async function saveGrants(botId: string, grants: readonly Grant[]): Promise<void> {
  await prisma.$transaction([
    prisma.botGrant.deleteMany({ where: { botId } }),
    prisma.botGrant.createMany({ data: grants.map((grant) => ({ botId, projectId: grant.projectId, role: roleOfScopes(grant.scopes), scopes: orderedScopes(grant.scopes), resources: [...new Set(grant.resources)] })) }),
    prisma.bot.update({ where: { id: botId }, data: { updatedAt: new Date() } }),
  ]);
}

export async function duplicateBot(id: string, name: string, actorId: string): Promise<BotRecord> {
  const source = await prisma.bot.findUnique({ where: { id }, include: { grants: true, knowledge: true } });
  if (!source) throw new Error('bots.error.missing');
  const row = await prisma.$transaction(async (tx) => {
    const bot = await tx.bot.create({ data: { name, description: source.description, purpose: source.purpose, audience: source.audience, enabled: false, config: source.config as object, storage: source.storage as object, storeId: source.storeId, createdById: actorId } });
    if (source.grants.length) await tx.botGrant.createMany({ data: source.grants.map((grant) => ({ botId: bot.id, projectId: grant.projectId, role: grant.role, scopes: grant.scopes, resources: grant.resources })) });
    if (source.knowledge.length) await tx.botKnowledge.createMany({ data: source.knowledge.map((entry) => ({ botId: bot.id, title: entry.title, content: entry.content, enabled: entry.enabled, position: entry.position })) });
    await copyFlows(tx, id, bot.id, actorId);
    return bot;
  });
  return botRecord(row);
}

async function checkKnowledge(botId: string, change: { id: string | null; entry: Entry }): Promise<void> {
  const [bot, rows] = await Promise.all([botById(botId), prisma.botKnowledge.findMany({ where: { botId }, select: { id: true, title: true, content: true, enabled: true } })]);
  if (!bot) throw new KnowledgeLimit('bots.error.missing');
  const after = [...rows.filter((row) => row.id !== change.id), change.entry];
  if (!change.id || botTextSize(bot.config, after) > botTextSize(bot.config, rows)) await checkText(bot.config, after);
}

export async function saveKnowledge(botId: string, id: string | null, input: KnowledgeInput): Promise<KnowledgeView> {
  const entry = knowledgeSchema.parse(input);
  if (id) {
    const existing = await prisma.botKnowledge.findFirst({ where: { id, botId }, select: { id: true } });
    if (!existing) throw new KnowledgeLimit('bots.error.knowledgeMissing');
  }
  await checkKnowledge(botId, { id, entry });
  if (id) return knowledgeView(await prisma.botKnowledge.update({ where: { id }, data: entry }));
  const last = await prisma.botKnowledge.aggregate({ where: { botId }, _max: { position: true } });
  return knowledgeView(await prisma.botKnowledge.create({ data: { ...entry, botId, position: (last._max.position ?? -1) + 1 } }));
}

export async function deleteKnowledge(botId: string, id: string): Promise<boolean> {
  const { count } = await prisma.botKnowledge.deleteMany({ where: { id, botId } });
  return count > 0;
}

export async function moveKnowledge(botId: string, id: string, direction: -1 | 1): Promise<void> {
  const rows = await prisma.botKnowledge.findMany({ where: { botId }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], select: { id: true } });
  const index = rows.findIndex((row) => row.id === id);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= rows.length) return;
  const order = rows.map((row) => row.id);
  [order[index], order[target]] = [order[target], order[index]];
  await prisma.$transaction(order.map((entryId, position) => prisma.botKnowledge.update({ where: { id: entryId }, data: { position } })));
}

export interface BotSummary {
  id: string;
  name: string;
  description: string;
  purpose: BotPurpose;
  audience: Audience;
  enabled: boolean;
  projects: number;
  knowledge: number;
  channels: { id: string; provider: string; enabled: boolean; status: string }[];
  conversations: Amount;
  handoffs: Amount;
  lastMessageAt: number | null;
}

export async function listBotSummaries(now = Date.now()): Promise<BotSummary[]> {
  const since = new Date(now - 7 * 86_400_000);
  const rows = await prisma.bot.findMany({ orderBy: { name: 'asc' }, include: { channels: { select: { id: true, provider: true, enabled: true, status: true }, orderBy: { createdAt: 'asc' } }, _count: { select: { grants: true, knowledge: true } } } });
  return inPool(rows, AT_ONCE, async (row) => {
    const record = botRecord(row);
    const [conversations, handoffs, latest] = await Promise.all([
      talkAmount(row.id, { since }),
      talkAmount(row.id, { status: 'handoff' }),
      prisma.botConversation.findFirst({ where: { botId: row.id, testId: null }, orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }], select: { lastMessageAt: true } }),
    ]);
    return {
      id: record.id,
      name: record.name,
      description: record.description,
      purpose: record.purpose,
      audience: record.audience,
      enabled: record.enabled,
      projects: row._count.grants,
      knowledge: row._count.knowledge,
      channels: row.channels,
      conversations,
      handoffs,
      lastMessageAt: latest?.lastMessageAt.getTime() ?? null,
    };
  });
}

export async function botNameTaken(name: string, exceptId: string | null): Promise<boolean> {
  const row = await prisma.bot.findFirst({ where: { name: { equals: name, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true } });
  return Boolean(row);
}
