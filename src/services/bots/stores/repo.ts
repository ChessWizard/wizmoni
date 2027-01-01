import type { BotStore } from '@prisma/client';
import type { z } from 'zod';
import type { StoreAccount, StoreOrigin } from '@/core/bots/stores/built-in';
import { INSTALLED_ID, STORE_NAMES, accountFrom, originOf } from '@/core/bots/stores/built-in';
import type { StoreConfig, StoreKind, StoreState, storeFormSchema } from '@/core/bots/stores/model';
import { STORE_KINDS, STORE_STATES, missingColumns, storeConfigSchema, storePlace } from '@/core/bots/stores/model';
import type { CodedParams } from '@/core/format/coded';
import { coded } from '@/core/format/coded';
import { describeError } from '@/core/format/errors';
import { stableJson } from '@/core/claude/console';
import { decryptJson, encryptJson } from '@/services/auth/crypto';
import { prisma } from '@/services/db/client';
import { isTunnelled, isTunnelledUrl } from '@/services/net/dial';
import { clickhouseStore } from './clickhouse';
import type { StoreDriver } from './driver';
import { postgresStore } from './postgres';

export class StoreProblem extends Error {
  constructor(key: string, params: CodedParams = {}) {
    super(coded(key, params));
    this.name = 'StoreProblem';
  }
}

export type StoreInput = z.infer<typeof storeFormSchema>;

const EXAMINE_MS = 60_000;

function driverFor(config: StoreConfig, password: string | null): StoreDriver {
  if (config.kind === 'postgres' ? isTunnelled(config.address) : isTunnelledUrl(config.url)) throw new StoreProblem('bots.stores.error.tunnel');
  return config.kind === 'postgres' ? postgresStore(config, password) : clickhouseStore(config, password);
}

const passwordOf = (row: Pick<BotStore, 'secret'> | null) => decryptJson<{ password?: string }>(row?.secret)?.password ?? null;

export function storeDriver(row: Pick<BotStore, 'config' | 'secret'>): StoreDriver {
  return driverFor(storeConfigSchema.parse(row.config), passwordOf(row));
}

async function examine(driver: StoreDriver): Promise<{ version: string; search: boolean }> {
  return driver.open(async (session) => {
    const version = await session.version();
    if (missingColumns(await session.columns()).length) {
      await session.create().catch((error: unknown) => {
        throw new StoreProblem('bots.stores.error.create', { reason: describeError(error) });
      });
    }
    const missing = missingColumns(await session.columns());
    if (missing.length) throw new StoreProblem('bots.stores.error.tables', { tables: missing.slice(0, 6).join(', ') });
    return { version, search: await session.createSearch() };
  }, EXAMINE_MS);
}

export interface StoreView {
  id: string;
  name: string;
  origin: StoreOrigin;
  kind: StoreKind;
  place: string;
  config: StoreConfig;
  hasPassword: boolean;
  status: StoreState;
  error: string | null;
  version: string;
  search: boolean;
  checkedAt: number | null;
  writtenAt: number | null;
  bots: { id: string; name: string }[];
  waiting: number;
  removals: number;
}

const pick = <T extends string>(list: readonly T[], value: string, fallback: T): T => ((list as readonly string[]).includes(value) ? (value as T) : fallback);

const sameAccount = (row: BotStore, { config, password }: StoreAccount) => {
  const kept = storeConfigSchema.safeParse(row.config);
  return kept.success && stableJson(kept.data) === stableJson(config) && passwordOf(row) === password;
};

async function writeBuiltIn(id: string, name: string, account: StoreAccount, createdById: string | null): Promise<void> {
  const row = await prisma.botStore.findUnique({ where: { id }, include: { bots: { select: { id: true } } } });
  if (row && sameAccount(row, account)) return;
  const data = { kind: account.config.kind, config: account.config, secret: account.password ? encryptJson({ password: account.password }) : null, status: 'new', error: null, failures: 0, retryAt: null };
  if (!row) {
    const taken = await prisma.botStore.findUnique({ where: { name }, select: { id: true } });
    await prisma.botStore.createMany({ data: [{ id, name: taken ? `${name} ${id}` : name, createdById, ...data }], skipDuplicates: true });
    return;
  }
  const before = storeConfigSchema.safeParse(row.config);
  await prisma.botStore.update({ where: { id }, data });
  if (row.bots.length && (!before.success || storePlace(before.data) !== storePlace(account.config))) await writeAgain(id, row.bots.map((bot) => bot.id));
}

export async function keepInstalled(): Promise<void> {
  const account = accountFrom(process.env.WIZMONI_CONVERSATIONS_URL);
  if (account) await writeBuiltIn(INSTALLED_ID, STORE_NAMES.installer, account, null);
}

export async function keepBuiltIn(id: string, name: string, account: StoreAccount, userId: string): Promise<void> {
  await writeBuiltIn(id, name, account, userId);
  const problem = await checkStore(id);
  if (problem) throw new StoreProblem('bots.stores.install.error.refused', { reason: problem });
}

export async function listStores(): Promise<StoreView[]> {
  await keepInstalled();
  const rows = await prisma.botStore.findMany({ orderBy: { name: 'asc' }, include: { bots: { select: { id: true, name: true }, orderBy: { name: 'asc' } }, _count: { select: { tasks: { where: { removal: { path: ['kind'], not: AGAIN_KIND } } } } } } });
  const botIds = rows.flatMap((row) => row.bots.map((bot) => bot.id));
  const waiting = botIds.length ? await prisma.botConversation.groupBy({ by: ['botId'], where: { botId: { in: botIds }, testId: null, unstored: { gt: 0 } }, _count: { _all: true } }) : [];
  return rows.flatMap((row) => {
    const config = storeConfigSchema.safeParse(row.config);
    if (!config.success) return [];
    return {
      id: row.id,
      name: row.name,
      origin: originOf(row.id),
      kind: pick(STORE_KINDS, row.kind, 'postgres'),
      place: storePlace(config.data),
      config: config.data,
      hasPassword: Boolean(passwordOf(row)),
      status: pick(STORE_STATES, row.status, 'new'),
      error: row.error,
      version: row.version,
      search: row.search,
      checkedAt: row.checkedAt?.getTime() ?? null,
      writtenAt: row.writtenAt?.getTime() ?? null,
      bots: row.bots,
      waiting: waiting.filter((item) => row.bots.some((bot) => bot.id === item.botId)).reduce((sum, item) => sum + item._count._all, 0),
      removals: row._count.tasks,
    };
  });
}

/** Everything these bots still have here is written to their database again. */
export const AGAIN_KIND = 'again';

export async function writeAgain(storeId: string, botIds: readonly string[]): Promise<void> {
  const ids = [...botIds];
  await prisma.$transaction([
    prisma.botStoreTask.deleteMany({ where: { botId: { in: ids }, removal: { path: ['kind'], equals: AGAIN_KIND } } }),
    prisma.botMeeting.updateMany({ where: { botId: { in: ids } }, data: { storedAt: null } }),
    ...ids.map((botId) => prisma.botStoreTask.create({ data: { storeId, botId, removal: { kind: AGAIN_KIND, after: '' } } })),
  ]);
}

export async function saveStore(id: string | null, input: StoreInput, userId: string): Promise<BotStore> {
  const [known, twin] = await Promise.all([id ? prisma.botStore.findUnique({ where: { id }, include: { bots: { select: { id: true } } } }) : null, prisma.botStore.findUnique({ where: { name: input.name }, select: { id: true } })]);
  if (id && !known) throw new StoreProblem('bots.stores.error.missing');
  if (id && originOf(id) !== 'own') throw new StoreProblem('bots.stores.error.builtIn');
  if (known && known.kind !== input.config.kind) throw new StoreProblem('bots.stores.error.kind');
  if (twin && twin.id !== id) throw new StoreProblem('bots.stores.error.twin', { name: input.name });
  const password = input.password ?? passwordOf(known);
  const found = await examine(driverFor(input.config, password));
  const now = new Date();
  const data = { name: input.name, kind: input.config.kind, config: input.config, secret: password ? encryptJson({ password }) : null, status: 'ready', error: null, failures: 0, retryAt: null, checkedAt: now, ...found };
  if (!known) return prisma.botStore.create({ data: { ...data, createdById: userId } });
  const before = storeConfigSchema.safeParse(known.config);
  const row = await prisma.botStore.update({ where: { id: known.id }, data });
  if (known.bots.length && (!before.success || storePlace(before.data) !== storePlace(input.config))) await writeAgain(known.id, known.bots.map((bot) => bot.id));
  return row;
}

export async function checkStore(id: string): Promise<string | null> {
  const row = await prisma.botStore.findUnique({ where: { id } });
  if (!row) return 'bots.stores.error.missing';
  try {
    await prisma.botStore.update({ where: { id }, data: { ...(await examine(storeDriver(row))), status: 'ready', error: null, failures: 0, retryAt: null, checkedAt: new Date() } });
    return null;
  } catch (error) {
    const reason = error instanceof StoreProblem ? error.message : describeError(error);
    await prisma.botStore.update({ where: { id }, data: { status: 'error', error: reason, checkedAt: new Date() } });
    return reason;
  }
}

export async function deleteStore(id: string): Promise<string | null> {
  const [bots, conversations, meetings] = await Promise.all([prisma.bot.count({ where: { storeId: id } }), prisma.botConversation.count({ where: { movedTo: id } }), prisma.botMeeting.count({ where: { movedTo: id } })]);
  if (id === INSTALLED_ID && accountFrom(process.env.WIZMONI_CONVERSATIONS_URL)) return 'bots.stores.error.installed';
  if (bots) return coded('bots.stores.error.used', { count: bots });
  if (conversations + meetings) return coded('bots.stores.error.holds', { count: conversations + meetings });
  const { count } = await prisma.botStore.deleteMany({ where: { id } });
  return count ? null : 'bots.stores.error.missing';
}
