import type { SdkReadiness, SdkSubject, SubjectReadiness } from './setup';

/** `wait` can only be waited for, `note` is good to know; `todo` keeps the real thing from working. */
export type ReadyState = 'ok' | 'todo' | 'wait' | 'note';
export type ReadyId = 'server' | 'address' | 'bot' | 'web' | 'pageKey' | 'secretKey' | 'visit';

export interface ReadyPoint {
  id: ReadyId;
  state: ReadyState;
}

export interface Needs {
  /** The page shows the chat, so it needs a key for its address. */
  page: boolean;
  /** What a server has to be allowed to do; null when no server takes part. */
  scopes: readonly string[] | null;
}

export interface KeysInHand {
  pageKeyId: string | null;
  /** Made just now, and only in the memory of this tab. */
  secretKey: string | null;
}

export const NO_KEYS: KeysInHand = { pageKeyId: null, secretKey: null };

export interface Readiness {
  api: SdkReadiness;
  bot: SdkSubject | null;
  subject: SubjectReadiness | null;
}

export const fittingKeys = (subject: SubjectReadiness | null, scopes: readonly string[]) => subject?.serverKeys.filter((row) => scopes.every((scope) => row.scopes.includes(scope))) ?? [];

/** What is there and what is missing until a site or a server can use the bot, in the order one takes care of it. */
export function readyPoints({ api, bot, subject }: Readiness, needs: Needs, keys: KeysInHand): ReadyPoint[] {
  const point = (id: ReadyId, isThere: boolean, otherwise: ReadyState = 'todo'): ReadyPoint => ({ id, state: isThere ? 'ok' : otherwise });
  return [
    point('server', api.servers > 0),
    point('address', api.apiUrl !== null),
    point('bot', Boolean(bot?.isOn), bot ? 'todo' : 'note'),
    ...(bot && needs.page ? [point('web', bot.isWebOn), point('pageKey', Boolean(subject?.pageKeys.length))] : []),
    ...(bot && needs.scopes ? [point('secretKey', keys.secretKey !== null || fittingKeys(subject, needs.scopes).length > 0)] : []),
    ...(bot && needs.page ? [point('visit', Boolean(subject?.visits), 'wait')] : []),
  ];
}

export const openPoints = (points: readonly ReadyPoint[]): number => points.filter((point) => point.state === 'todo').length;
