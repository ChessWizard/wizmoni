import { z } from 'zod';
import type { TalkColumn, TalkWords } from '@/core/bots/export';
import { TALK_COLUMNS, TALK_FORMATS, TALK_TYPES } from '@/core/bots/export';
import { BOT_PROVIDERS, CONVERSATION_STATUSES } from '@/core/bots/model';
import { isTimeZone } from '@/core/flows/cron';
import { asciiSlug, isoWallTime } from '@/core/reports/model';
import { audit } from '@/services/audit/log';
import { apiFeature } from '@/services/auth/guard';
import { exportConversations } from '@/services/bots/conversation-export';
import { botById } from '@/services/bots/repo';
import { StoreUnreachable, reachStores } from '@/services/bots/stores/read';
import { getLocale } from '@/services/panel/locale';
import { createTranslator, translateDynamic } from '@/shared/i18n/translate';

export const dynamic = 'force-dynamic';

const time = z.coerce.number().int().positive().optional();
const query = z.object({
  format: z.enum(TALK_FORMATS).default('csv'),
  provider: z.enum(BOT_PROVIDERS).optional(),
  status: z.enum(CONVERSATION_STATUSES).optional(),
  query: z.string().trim().max(200).optional(),
  person: z.string().max(300).optional(),
  from: time,
  to: time,
  ids: z
    .string()
    .max(20_000)
    .transform((value) => value.split(',').filter(Boolean))
    .default([]),
  zone: z.string().max(60).default('UTC'),
  check: z.literal('1').optional(),
});

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await apiFeature('bots.conversations');
  if (!user) return new Response('unauthorized', { status: 401 });
  const parsed = query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return new Response('bots.error.invalid', { status: 400 });
  const [bot, locale] = await Promise.all([botById(id), getLocale()]);
  if (!bot) return new Response('bots.error.missing', { status: 404 });
  const { format, ids, person, zone, check, ...filter } = parsed.data;
  const t = createTranslator(locale);
  const told = (prefix: string) => (value: string) => translateDynamic(locale, `${prefix}.${value}`, undefined, value);
  const timeZone = isTimeZone(zone) ? zone : 'UTC';
  const words: TalkWords = {
    columns: Object.fromEntries(TALK_COLUMNS.map((column) => [column, t(`bots.export.column.${column}`)])) as Record<TalkColumn, string>,
    channel: told('bots.provider'),
    status: told('bots.conversation.status'),
    role: told('bots.export.role'),
    time: (at) => isoWallTime(at, timeZone),
  };
  try {
    await reachStores(id);
  } catch (error) {
    if (!(error instanceof StoreUnreachable)) throw error;
    return new Response(t('bots.export.unreachable', { store: error.store }), { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  }
  if (check) return new Response(null, { status: 204 });
  await audit('bots.conversations.exported', { botId: id, format, ...(ids.length ? { conversations: ids.length } : { filter: { ...filter, ...(person ? { person } : {}) } }) }, { userId: user.id });
  const pieces = exportConversations(id, { ...filter, contacts: person ? [person] : null }, ids, format, words);
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await pieces.next();
        if (next.done) controller.close();
        else controller.enqueue(encoder.encode(next.value));
      } catch (error) {
        controller.error(error);
      }
    },
    async cancel() {
      await pieces.return(undefined);
    },
  });
  const file = `${asciiSlug(bot.name) || 'bot'}-${isoWallTime(Date.now(), timeZone).slice(0, 10)}.${format}`;
  return new Response(body, { headers: { 'content-type': TALK_TYPES[format], 'content-disposition': `attachment; filename="${file}"`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
}
