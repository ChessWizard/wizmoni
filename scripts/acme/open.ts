import { chmod, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { API_SCOPES, apiKeyInputSchema } from '@/core/api/keys';
import type { BotConfig } from '@/core/bots/model';
import { PURPOSE_SHAPES, ROLE_SCOPES, botFormSchema, grantSchema } from '@/core/bots/model';
import { webSettingsSchema } from '@/core/webchat/model';
import { createApiKey, revokeApiKey } from '@/services/api/keys';
import { ensureOwner } from '@/services/auth/bootstrap';
import { saveChannel } from '@/services/bots/channels';
import { createBot } from '@/services/bots/repo';
import { prisma } from '@/services/db/client';
import { savePicture } from '@/services/pictures/store';
import { createProject } from '@/services/projects/repo';
import { newVerifyToken } from '@/services/whatsapp/api';

interface ShopWords {
  language: 'en' | 'tr';
  nav: { lamps: string };
  shop: { lead: string };
  lamps: { name: string; price: string; about: string; question: string }[];
  order: { question: string };
  help: { returnsAsk: string; deliveryAsk: string };
  bot: { greeting: string; starters: string[]; teaser: string; otherwise: string; answers: { when: string; text: string; handOff?: boolean }[] };
}

export interface OpenedAcme {
  project: { name: string; slug: string };
  bot: { id: string; name: string; isNew: boolean };
}

const BOT = 'Lumi';
const KEY = 'Acme shop';
const KEY_DAYS = 90;
const WRITTEN = '# Written by `npm run demo:acme` of wizmoni.';

const readJson = async <T>(folder: string, ...path: string[]) => JSON.parse(await readFile(join(folder, ...path), 'utf8')) as T;

async function owner() {
  const find = () => prisma.user.findFirst({ where: { role: 'OWNER', disabled: false }, orderBy: { createdAt: 'asc' } });
  const known = (await find()) ?? (await ensureOwner(), await find());
  if (!known) throw new Error('This wizmoni has no owner yet. Open the console once and create the first account.');
  return known;
}

function knowledgeOf({ nav, lamps, order, help, bot, language }: ShopWords) {
  const answerTo = (question: string) => bot.answers.find(({ when }) => [question, question.toLocaleLowerCase(language)].some((text) => new RegExp(when, 'i').test(text)))?.text ?? bot.otherwise;
  const questions = [...lamps.map((lamp) => lamp.question), order.question, help.returnsAsk, help.deliveryAsk];
  return [{ title: nav.lamps, content: lamps.map(({ name, price, about }) => `- ${name}: ${price}. ${about}`).join('\n') }, ...questions.map((question) => ({ title: question, content: answerTo(question) }))];
}

async function lumi(shop: string, words: ShopWords, projectId: string, userId: string) {
  const bots = await prisma.bot.findMany({ where: { name: { startsWith: BOT }, grants: { some: { projectId } } } });
  const known = bots.find(({ config }) => (config as Partial<BotConfig> | null)?.primaryLanguage === words.language);
  if (known) return { id: known.id, name: known.name, isNew: false };
  const { audience, role, tone, answerLength, unknownPolicy, actions } = PURPOSE_SHAPES.support;
  const { greeting, starters, teaser, answers } = words.bot;
  const handoffMessage = answers.find((answer) => answer.handOff)?.text ?? '';
  const isTaken = (await prisma.bot.count({ where: { name: BOT } })) > 0;
  const form = botFormSchema.parse({ name: isTaken ? `${BOT} (${words.language})` : BOT, description: words.shop.lead, purpose: 'support', audience, config: { greeting, primaryLanguage: words.language, tone, answerLength, unknownPolicy, actions, handoffMessage } });
  const look = await readJson<Record<string, unknown>>(shop, 'look.json');
  const logo = await savePicture({ name: 'lumi.gif', data: await readFile(join(shop, 'site', 'lumi.gif')), userId });
  const settings = webSettingsSchema.parse({ visitors: 'anyone', starters, files: true, appearance: { ...look, title: BOT, avatarUrl: logo.ref, teaser } });
  const bot = await createBot(form, [grantSchema.parse({ projectId, role, scopes: ROLE_SCOPES[role] })], userId, knowledgeOf(words));
  await saveChannel({ id: null, botId: bot.id, provider: 'web', enabled: true, config: settings, secret: { seed: newVerifyToken() }, externalId: `web:${bot.id}` });
  return { id: bot.id, name: bot.name, isNew: true };
}

async function keysFor(botId: string, origin: string, userId: string) {
  const before = await prisma.apiKey.findMany({ where: { name: KEY, botIds: { equals: [botId] }, revokedAt: null }, select: { id: true } });
  for (const { id } of before) await revokeApiKey(id);
  const make = async (kind: 'secret' | 'publishable') => (await createApiKey(apiKeyInputSchema.parse({ kind, name: KEY, botIds: [botId], scopes: [...API_SCOPES], origins: [origin], expiresInDays: KEY_DAYS }), userId)).key;
  return { secret: await make('secret'), publishable: await make('publishable') };
}

export async function openAcme({ shop, language, origin, apiUrl }: { shop: string; language: string; origin: string; apiUrl: string }): Promise<OpenedAcme> {
  const file = join(shop, '.env');
  const kept = await readFile(file, 'utf8').catch(() => WRITTEN);
  if (!kept.startsWith(WRITTEN)) throw new Error(`${file} was not written by this command. Move it away first.`);
  const words = await readJson<ShopWords>(shop, 'words', `${language}.json`);
  const { id: userId } = await owner();
  const project = (await prisma.project.findUnique({ where: { slug: 'acme' } })) ?? (await createProject({ name: 'Acme', description: words.shop.lead, environment: 'CLOUD' }));
  const bot = await lumi(shop, words, project.id, userId);
  const keys = await keysFor(bot.id, origin, userId);
  const values = { WIZMONI_API_URL: apiUrl, WIZMONI_SECRET_KEY: keys.secret, WIZMONI_PUBLISHABLE_KEY: keys.publishable, WIZMONI_BOT: bot.id };
  await writeFile(file, [WRITTEN, ...Object.entries(values).map(([name, value]) => `${name}=${value}`), ''].join('\n'), { mode: 0o600 });
  await chmod(file, 0o600);
  return { project: { name: project.name, slug: project.slug }, bot };
}
