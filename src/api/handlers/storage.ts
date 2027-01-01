import type { ApiBotStorage } from '@/core/api/contract';
import { ApiProblem } from '@/core/api/problems';
import { botStorageSchema, storageTold } from '@/core/bots/storage';
import { audit } from '@/services/audit/log';
import type { BotStorageView } from '@/services/bots/storage';
import { botStorageView, saveBotStorage } from '@/services/bots/storage';
import type { StoreView } from '@/services/bots/stores/repo';
import { StoreProblem } from '@/services/bots/stores/repo';
import type { Handlers } from '../context';
import { reachBot } from '../context';

const databaseView = ({ id, name, kind, status }: StoreView) => ({ id, name, kind, status });

function storageView({ storage, storeId, stores, here, waiting }: BotStorageView): ApiBotStorage {
  const databases = stores.map(databaseView);
  return {
    ...storage,
    database: databases.find((item) => item.id === storeId) ?? null,
    databases,
    held: { conversations: here.conversations.count, messages: here.messages.count, estimated: here.conversations.about || here.messages.about, oldestAt: here.oldest === null ? null : new Date(here.oldest).toISOString() },
    waiting: waiting.count,
  };
}

async function viewOf(botId: string): Promise<BotStorageView> {
  const view = await botStorageView(botId);
  if (!view) throw new ApiProblem('bot_not_found', 'This key reaches no bot with that id.');
  return view;
}

export const storageHandlers: Handlers<'storage.get' | 'storage.update'> = {
  'storage.get': async ({ caller, params }) => storageView(await viewOf((await reachBot(caller.key, params.botId)).id)),

  'storage.update': async ({ caller, params, body }) => {
    const bot = await reachBot(caller.key, params.botId);
    const before = await viewOf(bot.id);
    const { databaseId, leaving, ...change } = body;
    const { storage, storeId } = botStorageSchema.parse({ storage: { ...before.storage, ...change }, storeId: databaseId === undefined ? before.storeId : databaseId, leaving });
    if (databaseId && storage.keep === 'needed') throw new ApiProblem('invalid_parameter', 'Conversations that are kept only while they are needed do not go to another database.', { param: 'databaseId' });
    try {
      await saveBotStorage(bot.id, { storage, storeId, leaving });
    } catch (error) {
      if (error instanceof StoreProblem) throw new ApiProblem('invalid_parameter', error.message.startsWith('bots.stores.error.missing') ? 'There is no such database. `databases` lists the ones that are connected.' : 'This database does not answer yet, so nothing was changed. Its state is on the Storage tab of the bot.', { param: 'databaseId' });
      throw error;
    }
    const after = await viewOf(bot.id);
    await audit('bots.storage.saved', { bot: bot.name, ...storageTold(storage), store: after.stores.find((item) => item.id === after.storeId)?.name ?? null, ...(before.storeId && before.storeId !== after.storeId ? { leaving } : {}), via: 'api', key: caller.key.name });
    return storageView(after);
  },
};
