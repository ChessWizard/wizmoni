import type { ApiChatConfig } from '../api/contract';
import type { BotConfig, Audience } from '../bots/model';
import { sharedLimits } from '../bots/limits';
import { pictureAddress } from '../pictures/model';
import type { WebSettings } from './model';
import { WEB_PICTURES } from './model';

export interface ChatBot {
  id: string;
  name: string;
  description: string;
  audience: Audience;
  config: BotConfig;
}

export function greetingOf(chat: { bot: Pick<ChatBot, 'config'>; settings: Pick<WebSettings, 'greeting'> }): string {
  return chat.settings.greeting || chat.bot.config.greeting;
}

/** What a page needs to show the chat of a bot. The API gives it to sites, the console to its simulator. */
export function chatConfigOf({ bot, settings }: { bot: ChatBot; settings: WebSettings }): ApiChatConfig {
  const { appearance } = settings;
  const shared = sharedLimits(bot.config.limits);
  return {
    bot: { id: bot.id, name: bot.name, description: bot.audience === 'external' ? bot.description : '' },
    signIn: settings.visitors === 'signed' ? 'required' : 'optional',
    language: bot.config.language,
    greeting: greetingOf({ bot, settings }),
    starters: settings.starters,
    features: { files: settings.files && bot.config.files, rating: settings.rating, history: settings.history, person: settings.person },
    limits: { message: settings.messageMax, files: shared.files, imageBytes: shared.image, fileBytes: shared.file, totalBytes: shared.total },
    privacyUrl: settings.privacyUrl || null,
    appearance: { ...appearance, title: appearance.title || bot.name },
  };
}

export function withPictureAddresses(config: ApiChatConfig, apiUrl: string): ApiChatConfig {
  const { appearance } = config;
  const found = WEB_PICTURES.flatMap((name) => (appearance[name] ? [[name, pictureAddress(appearance[name], apiUrl)] as const] : []));
  return { ...config, appearance: { ...appearance, ...Object.fromEntries(found) } };
}
