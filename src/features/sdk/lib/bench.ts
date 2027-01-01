import type { ReactNode } from 'react';
import type { AboutBot } from '@/core/sdk/design';
import type { SdkPart, SdkProduct } from '@/core/sdk/manifest';
import type { SdkSubject } from '@/core/sdk/setup';
import type { OpenedSdk } from './load';
import type { Work } from './use-work';

/** What every studio works with: the version that is open, whose chat is shown, and what is being made. */
export interface Bench {
  sdk: OpenedSdk;
  product: SdkProduct;
  work: Work;
  bots: readonly SdkSubject[];
  bot: SdkSubject | null;
  onBot: (id: string | null) => void;
  /** The version and the bot, chosen above every studio. */
  pickers: ReactNode;
  /** Saved setups. */
  setups: ReactNode;
  /** A request that was written on the overview and is taken care of here. */
  asked: string | null;
}

export type StudioProps<P extends SdkPart> = { bench: Bench; part: P };

/** The settings of a bot, the way the simulator builds a bot like it. */
export function likeBot({ config }: SdkSubject): Record<string, unknown> {
  const { bot, ...rest } = config;
  return { ...bot, ...rest };
}

export const aboutBot = (bot: SdkSubject | null): AboutBot | null => (bot ? { name: bot.name.slice(0, 200), about: (bot.about || bot.config.greeting).slice(0, 4_000), language: bot.config.language, signIn: bot.config.signIn } : null);
