import type { Bot, BotGrant, BotKnowledge, Prisma } from '@prisma/client';
import type { AccessScope, Audience, BotConfig, BotFormData, BotPurpose, Grant, GrantRole, KnowledgeInput } from '@/core/bots/model';
import { ACCESS_SCOPES, AUDIENCES, BOT_PURPOSES, GRANT_ROLES, KNOWLEDGE_MAX_ENTRIES, KNOWLEDGE_TOTAL_MAX, ROLE_SCOPES, botConfigSchema, knowledgeSchema, knowledgeSize, orderedScopes, roleOfScopes } from '@/core/bots/model';
import { prisma } from '@/services/db/client';
import { copyFlows } from './flows';

export interface BotRecord {
  id: string;
  name: string;
  description: string;
  purpose: BotPurpose;
  audience: Audience;
  enabled: boolean;
  config: BotConfig;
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

export async function createBot(form: BotFormData, grants: readonly Grant[], actorId: string, knowledge: readonly { title: string; content: string }[] = []): Promise<BotRecord> {
  const row = await prisma.$transaction(async (tx) => {
    const bot = await tx.bot.create({ data: { ...botData(form), createdById: actorId } });
    if (grants.length) await tx.botGrant.createMany({ data: grants.map((grant) => ({ botId: bot.id, projectId: grant.projectId, role: roleOfScopes(grant.scopes), scopes: orderedScopes(grant.scopes), resources: grant.resources })) });
    if (knowledge.length) await tx.botKnowledge.createMany({ data: knowledge.map((entry, position) => ({ botId: bot.id, title: entry.title, content: entry.content, enabled: true, position })) });
    return bot;
  });
  return botRecord(row);
}

export async function updateBot(id: string, form: BotFormData): Promise<BotRecord> {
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
    const bot = await tx.bot.create({ data: { name, description: source.description, purpose: source.purpose, audience: source.audience, enabled: false, config: source.config as object, createdById: actorId } });
    if (source.grants.length) await tx.botGrant.createMany({ data: source.grants.map((grant) => ({ botId: bot.id, projectId: grant.projectId, role: grant.role, scopes: grant.scopes, resources: grant.resources })) });
    if (source.knowledge.length) await tx.botKnowledge.createMany({ data: source.knowledge.map((entry) => ({ botId: bot.id, title: entry.title, content: entry.content, enabled: entry.enabled, position: entry.position })) });
    await copyFlows(tx, id, bot.id, actorId);
    return bot;
  });
  return botRecord(row);
}

export class KnowledgeLimit extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'KnowledgeLimit';
  }
}

async function checkKnowledge(botId: string, change: { id: string | null; entry: { title: string; content: string; enabled: boolean } | null }): Promise<void> {
  const rows = await prisma.botKnowledge.findMany({ where: { botId }, select: { id: true, title: true, content: true, enabled: true } });
  const next = rows.filter((row) => row.id !== change.id).map((row) => ({ title: row.title, content: row.content, enabled: row.enabled }));
  if (change.entry) next.push(change.entry);
  if (next.length > KNOWLEDGE_MAX_ENTRIES) throw new KnowledgeLimit('bots.error.knowledgeCount');
  if (knowledgeSize(next) > KNOWLEDGE_TOTAL_MAX) throw new KnowledgeLimit('bots.error.knowledgeSize');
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
  conversations: number;
  handoffs: number;
  lastMessageAt: number | null;
}

export async function listBotSummaries(now = Date.now()): Promise<BotSummary[]> {
  const since = new Date(now - 7 * 86_400_000);
  const [rows, recent, handoffs, latest] = await Promise.all([
    prisma.bot.findMany({ orderBy: { name: 'asc' }, include: { channels: { select: { id: true, provider: true, enabled: true, status: true }, orderBy: { createdAt: 'asc' } }, _count: { select: { grants: true, knowledge: true } } } }),
    prisma.botConversation.groupBy({ by: ['botId'], where: { testId: null, lastMessageAt: { gte: since } }, _count: { _all: true } }),
    prisma.botConversation.groupBy({ by: ['botId'], where: { testId: null, status: 'handoff' }, _count: { _all: true } }),
    prisma.botConversation.groupBy({ by: ['botId'], where: { testId: null }, _max: { lastMessageAt: true } }),
  ]);
  const countOf = (list: { botId: string; _count: { _all: number } }[], id: string) => list.find((item) => item.botId === id)?._count._all ?? 0;
  return rows.map((row) => {
    const record = botRecord(row);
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
      conversations: countOf(recent, row.id),
      handoffs: countOf(handoffs, row.id),
      lastMessageAt: latest.find((item) => item.botId === row.id)?._max.lastMessageAt?.getTime() ?? null,
    };
  });
}

export async function botNameTaken(name: string, exceptId: string | null): Promise<boolean> {
  const row = await prisma.bot.findFirst({ where: { name: { equals: name, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true } });
  return Boolean(row);
}
